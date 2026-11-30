// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { Editor } from "@tiptap/react";
/**
 * The work of pictures in the text of a message being written (ADR-0044): uploading pictures,
 * carrying an earlier message's pictures into an answer or a forward, and fetching a draft's
 * pictures to draw them. `useDraftPictures` keeps the state and loads this module the first time
 * a picture is added, carried or drawn, so it is not part of the app's first load (rule D13).
 */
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
} from "../../shared/index";
import type { PictureWay } from "../components/editor/picture-node";
import { PICTURE_WAYS, pictureWays } from "../components/editor/picture-ways";
import { t } from "../i18n/index";
import api, { ApiError } from "../services/api";
import type { Attachment, Email } from "../types/index";
import { attachmentUrl } from "./attachments";
import { inlineImages } from "./inline-images";
import type { PasteLeft } from "./pasted-pictures";
import { PictureShelf } from "./picture-shelf";
import { fetchPicture } from "./pictures";
import { escapeHtml } from "./utils";

/** Why a picture did not go into the text (ADR-0044, decision 13). */
export type PictureLeftReason =
	| "kind"
	| "size"
	| "total"
	| "room"
	| "failed"
	| "carried"
	| PasteLeft;

/** A picture of the draft, by its content id. */
export interface Part {
	readonly id: string;
	readonly size: number;
}

/** A picture placed in the text: its content id and its text for people who do not see it. */
export interface Placed {
	readonly id: string;
	readonly text: string;
}

/** What the work is done with: the writing window's state, read when it is needed. */
export interface Desk {
	readonly mailboxId: string | undefined;
	/** The bytes the editor draws pictures from: made here when first needed. */
	readonly shelf: { current: PictureShelf | null };
	/** The draft's pictures, by content id in lower case. */
	readonly parts: Map<string, Part>;
	/** The message being written: work begun for an earlier one puts nothing in this one. */
	readonly session: () => number;
	ensureDraft(): Promise<string | null>;
	/** What the draft's other files take. */
	room(): { count: number; bytes: number };
	/** The editor of the text, while there is one. */
	editor(): Editor | null;
	/** Changes the body when no editor is there to take a picture. */
	setBody(change: (written: string) => string): void;
	/** Says the message changed, so it is saved as a typed change is. */
	touch(): void;
	leave(name: string | null, reason: PictureLeftReason, file?: File | null): void;
	/** A picture began (+1) or ended (-1) its way into the draft. */
	travelling(change: 1 | -1): void;
}

const kindOf = (type: string | undefined) => (type ?? "").split(";")[0]?.trim().toLowerCase() ?? "";

const pictureBytes = (desk: Desk) =>
	[...desk.parts.values()].reduce((sum, part) => sum + part.size, 0);

/** Puts pictures into the text: at the cursor, or after everything (an answer's, a forward's). */
function place(desk: Desk, pictures: readonly Placed[], where: "cursor" | "end") {
	if (pictures.length === 0) return;
	const nodes = pictures.map((one) => ({
		type: "picture",
		attrs: { src: `cid:${one.id}`, alt: one.text },
	}));
	const now = desk.editor();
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
		desk.setBody((written) => written + markup);
	}
	// Put in by the window, not typed: saved with the draft as a typed change is.
	desk.touch();
}

/** What the Worker's refusal of a picture means for the line under the text. */
function reasonOf(caught: unknown): PictureLeftReason {
	const code = caught instanceof ApiError ? caught.body.code : undefined;
	if (code === PICTURE_CODES.kind) return "kind";
	if (code === PICTURE_CODES.tooLarge) return "size";
	if (code === "DRAFT_TOO_MANY_FILES" || code === "DRAFT_FILES_TOO_LARGE") return "room";
	return "failed";
}

/** The window's shelf of bytes, made the first time it is needed. */
function shelfOf(desk: Desk): PictureShelf {
	desk.shelf.current ??= new PictureShelf();
	return desk.shelf.current;
}

/**
 * Gives the editor of the text what draws its pictures and takes pastes and drops
 * (`picture-ways.ts`), in place of what an earlier editor of the window was given.
 */
export function connect(desk: Desk, editor: Editor): void {
	if (editor.isDestroyed) return;
	editor.unregisterPlugin(PICTURE_WAYS);
	const paste = {
		isOwn: (id: string) => desk.parts.has(id.toLowerCase()),
		addPictures: (files: readonly File[], way: PictureWay) => void addPictures(desk, files, way),
		leftOut: (reasons: readonly PasteLeft[]) => {
			for (const reason of reasons) desk.leave(null, reason);
		},
	};
	editor.registerPlugin(pictureWays(paste, shelfOf(desk)));
}

/**
 * Takes the pictures a draft opened again already holds as the window's, and fetches their bytes
 * to draw them, checked before they are drawn.
 */
export function adopt(desk: Desk, held: readonly Attachment[], draftId: string | null): void {
	const session = desk.session();
	for (const file of held) {
		if (file.disposition !== "inline" || !file.content_id) continue;
		desk.parts.set(file.content_id.toLowerCase(), { id: file.id, size: file.size });
		if (draftId !== null) void holdPicture(desk, draftId, file, session);
	}
}

/** Fetches a picture of the draft and holds its bytes, checked as ADR-0028 checks them. */
export async function holdPicture(desk: Desk, draftId: string, file: Attachment, session: number) {
	if (!desk.mailboxId || !file.content_id) return;
	const picture = await fetchPicture(attachmentUrl(desk.mailboxId, draftId, file.id), file);
	if (picture !== null && session === desk.session()) shelfOf(desk).put(file.content_id, picture);
}

/** Uploads files as pictures, one after another, each placed at the cursor when it is there. */
export async function addPictures(desk: Desk, files: readonly File[], way: PictureWay) {
	const box = desk.mailboxId;
	if (!box) return;
	const session = desk.session();
	for (const file of files) {
		// A pasted picture has no name of its own: the browser's "image.png" is not one.
		const name = way === "paste" || file.name === "" ? null : file.name;
		const kind = inlinePictureKind(
			new Uint8Array(await file.slice(0, PICTURE_HEAD_BYTES).arrayBuffer()),
		);
		if (kind === null) {
			desk.leave(name, "kind", file);
			continue;
		}
		if (file.size > MAX_PICTURE_BYTES) {
			desk.leave(name, "size", file);
			continue;
		}
		if (pictureBytes(desk) + file.size > MAX_PICTURES_BYTES) {
			desk.leave(name, "total", file);
			continue;
		}
		const others = desk.room();
		if (
			others.count + desk.parts.size + 1 > MAX_ATTACHMENTS ||
			others.bytes + pictureBytes(desk) + file.size > MAX_ATTACHMENTS_BYTES
		) {
			desk.leave(name, "room");
			continue;
		}
		desk.travelling(1);
		try {
			const draftId = await desk.ensureDraft();
			if (draftId === null) throw new Error("no draft");
			const filename = pictureFilename(name, kind, t("Picture"));
			const declared = await api.declareDraftPicture(box, draftId, {
				name: filename,
				size: file.size,
			});
			await api.uploadDraftFile(box, draftId, declared.id, file, () => {});
			// Another message began: the picture stays its draft's, and goes nowhere here.
			if (session !== desk.session()) continue;
			desk.parts.set(declared.content_id.toLowerCase(), { id: declared.id, size: file.size });
			// The bytes just uploaded, given the kind their beginning was read to be.
			shelfOf(desk).put(declared.content_id, new Blob([file], { type: kind }));
			place(
				desk,
				[{ id: declared.content_id, text: pictureTextOf(name) ?? t("Picture") }],
				"cursor",
			);
		} catch (caught) {
			if (session !== desk.session()) continue;
			const reason = reasonOf(caught);
			desk.leave(name, reason, reason === "kind" || reason === "size" ? file : null);
		} finally {
			desk.travelling(-1);
		}
	}
}

/**
 * Carries the pictures of an earlier message's text into an answer or a forward (ADR-0044,
 * decision 17): those Podbay's reader would draw, of a kind a picture in the text may be, none
 * from Spam. They are copied inside the account and placed after the quoted text, in the order
 * the earlier text names them; what is not carried is named.
 */
export async function carryPictures(
	desk: Desk,
	original: Pick<Email, "id" | "body" | "folder_id" | "attachments">,
) {
	const box = desk.mailboxId;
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
	const session = desk.session();
	const draftId = await desk.ensureDraft();
	if (draftId === null || session !== desk.session()) return;
	const names = new Map(wanted.map((file) => [file.id, file.filename]));
	for (let from = 0; from < wanted.length; from += MAX_COPIED_AT_ONCE) {
		const ids = wanted.slice(from, from + MAX_COPIED_AT_ONCE).map((file) => file.id);
		try {
			const answer = await api.copyDraftFiles(box, draftId, {
				emailId: original.id,
				attachmentIds: ids,
				inline: true,
			});
			if (session !== desk.session()) return;
			const carried = answer.copied.filter((one) => typeof one.content_id === "string");
			for (const one of carried) {
				const id = (one.content_id as string).toLowerCase();
				desk.parts.set(id, { id: one.id, size: one.size });
				void holdPicture(
					desk,
					draftId,
					{ ...one, mimetype: one.type, content_id: id, disposition: "inline" },
					session,
				);
			}
			place(
				desk,
				carried.map((one) => ({
					id: one.content_id as string,
					text: pictureTextOf(one.filename) ?? t("Picture"),
				})),
				"end",
			);
			for (const one of answer.left) desk.leave(names.get(one.id) ?? null, "carried");
		} catch {
			if (session !== desk.session()) return;
			for (const id of ids) desk.leave(names.get(id) ?? null, "carried");
		}
	}
}
