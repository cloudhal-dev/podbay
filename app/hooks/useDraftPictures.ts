// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import {
	Folders,
	INLINE_PICTURE_TYPES,
	inlinePictureKind,
	MAX_ATTACHMENTS,
	MAX_ATTACHMENTS_BYTES,
	MAX_COPIED_AT_ONCE,
	MAX_PICTURE_BYTES,
	MAX_PICTURES_BYTES,
	PICTURE_CODES,
	PICTURE_HEAD_BYTES,
	pictureFilename,
	pictureTextOf,
} from "@podbay/mail/shared";
import type { Editor } from "@tiptap/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PictureSupport, PictureWay } from "~/components/editor/picture-node";
import { useUIStore } from "~/hooks/useUIStore";
import { t } from "~/i18n";
import { attachmentUrl } from "~/lib/attachments";
import { inlineImages } from "~/lib/inline-images";
import type { PasteLeft } from "~/lib/pasted-pictures";
import { PictureShelf } from "~/lib/picture-shelf";
import { fetchPicture } from "~/lib/pictures";
import { escapeHtml } from "~/lib/utils";
import api, { ApiError } from "~/services/api";
import type { Attachment, Email } from "~/types";

/** Why a picture did not go into the text (ADR-0044, decision 13). */
export type PictureLeftReason =
	| "kind"
	| "size"
	| "total"
	| "room"
	| "failed"
	| "carried"
	| PasteLeft;

/** A picture that did not go into the text, said in one line under it. */
export interface PictureLeft {
	readonly key: string;
	/** Its name, or `null` for one pasted without a name. */
	readonly name: string | null;
	readonly reason: PictureLeftReason;
	/** The file, when it could be attached instead ("Attach it instead"). */
	readonly file: File | null;
}

/** A picture of the draft, by its content id. */
interface Part {
	readonly id: string;
	readonly size: number;
}

const kindOf = (type: string | undefined) => (type ?? "").split(";")[0]?.trim().toLowerCase() ?? "";

/** What the Worker's refusal of a picture means for the line under the text. */
function reasonOf(caught: unknown): PictureLeftReason {
	const code = caught instanceof ApiError ? caught.body.code : undefined;
	if (code === PICTURE_CODES.kind) return "kind";
	if (code === PICTURE_CODES.tooLarge) return "size";
	if (code === "DRAFT_TOO_MANY_FILES" || code === "DRAFT_FILES_TOO_LARGE") return "room";
	return "failed";
}

/**
 * The pictures in the text of the message being written (ADR-0044). A picture is a file of the
 * draft marked `inline`: uploaded once, like a file, and named by the text as `cid:`. The editor
 * draws it from bytes this window holds (`shelf`): the file just uploaded, or the draft's own
 * fetched through the attachment route and checked (ADR-0028). An answer and a forward carry the
 * earlier message's pictures, copied inside the account, after the quoted text.
 *
 * `room` gives what the draft's other files take, so the two are held together to what a message
 * carries. `setBody` puts a picture in when no editor is there to take it; `touch` saves it.
 */
export function useDraftPictures(
	mailboxId: string | undefined,
	ensureDraft: () => Promise<string | null>,
	room: () => { count: number; bytes: number },
	setBody: (change: (written: string) => string) => void,
	touch: () => void,
) {
	const open = useUIStore((state) => state.isComposing);
	const shelf = useRef(new PictureShelf()).current;
	const parts = useRef(new Map<string, Part>());
	const editor = useRef<Editor | null>(null);
	/** Changes when the window starts another message, so late answers are not put in it. */
	const writing = useRef(0);
	const next = useRef(0);
	const [left, setLeft] = useState<PictureLeft[]>([]);
	const [travelling, setTravelling] = useState(0);
	/** The latest of what the callbacks below read, so the editor's support is made once. */
	const latest = useRef({ mailboxId, ensureDraft, room, setBody, touch });
	latest.current = { mailboxId, ensureDraft, room, setBody, touch };

	const pictureBytes = () => [...parts.current.values()].reduce((sum, part) => sum + part.size, 0);

	const leave = (name: string | null, reason: PictureLeftReason, file: File | null = null) => {
		next.current += 1;
		const key = `left-${next.current}`;
		setLeft((now) => [...now, { key, name, reason, file }]);
	};

	/** Puts pictures into the text: at the cursor, or after everything (an answer's, a forward's). */
	const place = (pictures: readonly { id: string; text: string }[], where: "cursor" | "end") => {
		if (pictures.length === 0) return;
		const nodes = pictures.map((one) => ({
			type: "picture",
			attrs: { src: `cid:${one.id}`, alt: one.text },
		}));
		const now = editor.current;
		if (now !== null && !now.isDestroyed) {
			if (where === "cursor") now.chain().focus().insertContent(nodes).run();
			else {
				// After the quoted text, inside the block of a text style when the message has one.
				const { doc } = now.state;
				const end =
					doc.lastChild?.type.name === "textStyleBlock" ? doc.content.size - 1 : doc.content.size;
				now
					.chain()
					.insertContentAt(
						end,
						nodes.map((node) => ({ type: "paragraph", content: [node] })),
					)
					.run();
			}
		} else {
			const markup = pictures
				.map((one) => `<p><img src="cid:${one.id}" alt="${escapeHtml(one.text)}"></p>`)
				.join("");
			latest.current.setBody((written) => written + markup);
		}
		// Put in by the window, not typed: saved with the draft as a typed change is.
		latest.current.touch();
	};

	/** Fetches a picture of the draft and holds its bytes, checked as ADR-0028 checks them. */
	const hold = async (draftId: string, file: Attachment, session: number) => {
		const box = latest.current.mailboxId;
		if (!box || !file.content_id) return;
		const picture = await fetchPicture(attachmentUrl(box, draftId, file.id), file);
		if (picture !== null && session === writing.current) shelf.put(file.content_id, picture);
	};

	/** Uploads files as pictures, one after another, each placed at the cursor when it is there. */
	const addPictures = async (files: readonly File[], way: PictureWay) => {
		const box = latest.current.mailboxId;
		if (!box) return;
		const session = writing.current;
		for (const file of files) {
			// A pasted picture has no name of its own: the browser's "image.png" is not one.
			const name = way === "paste" || file.name === "" ? null : file.name;
			const kind = inlinePictureKind(
				new Uint8Array(await file.slice(0, PICTURE_HEAD_BYTES).arrayBuffer()),
			);
			if (kind === null) {
				leave(name, "kind", file);
				continue;
			}
			if (file.size > MAX_PICTURE_BYTES) {
				leave(name, "size", file);
				continue;
			}
			if (pictureBytes() + file.size > MAX_PICTURES_BYTES) {
				leave(name, "total", file);
				continue;
			}
			const others = latest.current.room();
			if (
				others.count + parts.current.size + 1 > MAX_ATTACHMENTS ||
				others.bytes + pictureBytes() + file.size > MAX_ATTACHMENTS_BYTES
			) {
				leave(name, "room");
				continue;
			}
			setTravelling((count) => count + 1);
			try {
				const draftId = await latest.current.ensureDraft();
				if (draftId === null) throw new Error("no draft");
				const filename = pictureFilename(name, kind, t("Picture"));
				const declared = await api.declareDraftPicture(box, draftId, {
					name: filename,
					size: file.size,
				});
				await api.uploadDraftFile(box, draftId, declared.id, file, () => {});
				// Another message began: the picture stays its draft's, and goes nowhere here.
				if (session !== writing.current) continue;
				parts.current.set(declared.content_id.toLowerCase(), { id: declared.id, size: file.size });
				// The bytes just uploaded, given the kind their beginning was read to be.
				shelf.put(declared.content_id, new Blob([file], { type: kind }));
				place([{ id: declared.content_id, text: pictureTextOf(name) ?? t("Picture") }], "cursor");
			} catch (caught) {
				if (session !== writing.current) continue;
				const reason = reasonOf(caught);
				leave(name, reason, reason === "kind" || reason === "size" ? file : null);
			} finally {
				setTravelling((count) => count - 1);
			}
		}
	};

	/**
	 * Starts over for another message, with the pictures its draft already holds. Their bytes are
	 * fetched from the draft and checked before they are drawn.
	 */
	const reset = (held: readonly Attachment[] = [], draftId: string | null = null) => {
		writing.current += 1;
		shelf.clear();
		parts.current = new Map();
		setLeft([]);
		const session = writing.current;
		for (const file of held) {
			if (file.disposition !== "inline" || !file.content_id) continue;
			parts.current.set(file.content_id.toLowerCase(), { id: file.id, size: file.size });
			if (draftId !== null) void hold(draftId, file, session);
		}
	};

	/**
	 * Carries the pictures of an earlier message's text into an answer or a forward (ADR-0044,
	 * decision 17): those Podbay's reader would draw, of a kind a picture in the text may be, none
	 * from Spam. They are copied inside the account and placed after the quoted text, in the order
	 * the earlier text names them; what is not carried is named.
	 */
	const carry = async (original: Pick<Email, "id" | "body" | "folder_id" | "attachments">) => {
		const box = latest.current.mailboxId;
		if (!box || original.folder_id === Folders.SPAM) return;
		const body = (original.body ?? "").toLowerCase();
		const at = (file: Attachment) => {
			const found = body.indexOf(`cid:${(file.content_id ?? "").toLowerCase()}`);
			return found === -1 ? Number.MAX_SAFE_INTEGER : found;
		};
		const wanted = inlineImages(original.attachments ?? [])
			.filter((file) => INLINE_PICTURE_TYPES.includes(kindOf(file.mimetype)))
			.sort((a, b) => at(a) - at(b));
		if (wanted.length === 0) return;
		const session = writing.current;
		const draftId = await latest.current.ensureDraft();
		if (draftId === null || session !== writing.current) return;
		const names = new Map(wanted.map((file) => [file.id, file.filename]));
		for (let from = 0; from < wanted.length; from += MAX_COPIED_AT_ONCE) {
			const ids = wanted.slice(from, from + MAX_COPIED_AT_ONCE).map((file) => file.id);
			try {
				const answer = await api.copyDraftFiles(box, draftId, {
					emailId: original.id,
					attachmentIds: ids,
					inline: true,
				});
				if (session !== writing.current) return;
				const carried = answer.copied.filter((one) => typeof one.content_id === "string");
				for (const one of carried) {
					const id = (one.content_id as string).toLowerCase();
					parts.current.set(id, { id: one.id, size: one.size });
					void hold(
						draftId,
						{ ...one, mimetype: one.type, content_id: id, disposition: "inline" },
						session,
					);
				}
				place(
					carried.map((one) => ({
						id: one.content_id as string,
						text: pictureTextOf(one.filename) ?? t("Picture"),
					})),
					"end",
				);
				for (const one of answer.left) leave(names.get(one.id) ?? null, "carried");
			} catch {
				if (session !== writing.current) return;
				for (const id of ids) leave(names.get(id) ?? null, "carried");
			}
		}
	};

	// The bytes are let go when the window closes, and when it goes.
	useEffect(() => {
		if (!open) shelf.clear();
	}, [open, shelf]);
	useEffect(() => () => shelf.clear(), [shelf]);

	// What the editor is given: made once, reading the window's state when it is called.
	// biome-ignore lint/correctness/useExhaustiveDependencies: made once; it reads `latest` and refs
	const support = useMemo<PictureSupport>(
		() => ({
			shelf,
			isOwn: (id) => parts.current.has(id.toLowerCase()),
			addPictures: (files, way) => void addPictures(files, way),
			leftOut: (reasons) => {
				for (const reason of reasons) leave(null, reason);
			},
			attach: (now) => {
				editor.current = now;
			},
		}),
		[],
	);

	return {
		support,
		/** What did not go into the text, and why. */
		left,
		/** Takes a line about something left out away. */
		dismiss: (key: string) => setLeft((now) => now.filter((one) => one.key !== key)),
		/** Whether a picture is still on its way: a message is not sent before it arrived. */
		uploading: travelling > 0,
		/** The draft's pictures, as many and as large as they are: they count as its files. */
		count: () => parts.current.size,
		bytes: pictureBytes,
		reset,
		carry,
	};
}
