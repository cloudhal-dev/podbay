// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { Editor } from "@tiptap/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PictureSupport } from "../components/editor/picture-node";
import type { PictureShelf } from "../lib/picture-shelf";
import type { Desk, Part, PictureLeftReason } from "../lib/picture-work";
import type { Attachment, Email } from "../types/index";
import { useUIStore } from "./useUIStore";

export type { PictureLeftReason } from "../lib/picture-work";

/** A picture that did not go into the text, said in one line under it. */
export interface PictureLeft {
	readonly key: string;
	/** Its name, or `null` for one pasted without a name. */
	readonly name: string | null;
	readonly reason: PictureLeftReason;
	/** The file, when it could be attached instead ("Attach it instead"). */
	readonly file: File | null;
}

/** The work of pictures, loaded the first time it is needed: not part of the first load. */
const work = () => import("../lib/picture-work");

/**
 * The pictures in the text of the message being written (ADR-0044). A picture is a file of the
 * draft marked `inline`: uploaded once, like a file, and named by the text as `cid:`. The editor
 * draws it from bytes this window holds (`shelf`): the file just uploaded, or the draft's own
 * fetched through the attachment route and checked (ADR-0028). An answer and a forward carry the
 * earlier message's pictures, copied inside the account, after the quoted text. The work itself
 * is in `~/lib/picture-work`.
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
	/** The bytes the editor draws pictures from, made by the work when it is first loaded. */
	const shelf = useRef<PictureShelf | null>(null);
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

	const leave = (name: string | null, reason: PictureLeftReason, file: File | null = null) => {
		next.current += 1;
		const key = `left-${next.current}`;
		setLeft((now) => [...now, { key, name, reason, file }]);
	};

	/** What the work is done with, read when it is needed. */
	const desk = (): Desk => ({
		mailboxId: latest.current.mailboxId,
		shelf,
		parts: parts.current,
		session: () => writing.current,
		ensureDraft: () => latest.current.ensureDraft(),
		room: () => latest.current.room(),
		editor: () => editor.current,
		setBody: (change) => latest.current.setBody(change),
		touch: () => latest.current.touch(),
		leave,
		travelling: (change) => setTravelling((count) => count + change),
	});

	/**
	 * Starts over for another message, with the pictures its draft already holds. Their bytes are
	 * fetched from the draft and checked before they are drawn.
	 */
	const reset = (held: readonly Attachment[] = [], draftId: string | null = null) => {
		writing.current += 1;
		shelf.current?.clear();
		parts.current = new Map();
		setLeft([]);
		if (!held.some((file) => file.disposition === "inline")) return;
		const now = desk();
		void work().then((loaded) => loaded.adopt(now, held, draftId));
	};

	/** Carries the pictures of an earlier message's text into an answer or a forward. */
	const carry = async (original: Pick<Email, "id" | "body" | "folder_id" | "attachments">) =>
		(await work()).carryPictures(desk(), original);

	// The bytes are let go when the window closes, and when it goes.
	useEffect(() => {
		if (!open) shelf.current?.clear();
	}, [open]);
	useEffect(() => () => shelf.current?.clear(), []);

	// What the editor is given: made once, reading the window's state when it is called.
	// biome-ignore lint/correctness/useExhaustiveDependencies: made once; it reads `latest` and refs
	const support = useMemo<PictureSupport>(() => {
		const made: PictureSupport = {
			addPictures: (files, way) => {
				const now = desk();
				void work().then((loaded) => loaded.addPictures(now, files, way));
			},
			attach: (now) => {
				editor.current = now;
				// The editor draws pictures and takes pastes once the work is loaded; until then it
				// draws a picture as its text, and loads nothing.
				if (now !== null) void work().then((loaded) => loaded.connect(desk(), now));
			},
		};
		return made;
	}, []);

	return {
		support,
		/** What did not go into the text, and why. */
		left,
		/** Takes a line about something left out away. */
		dismiss: (key: string) => setLeft((now) => now.filter((one) => one.key !== key)),
		/** Whether a picture is still on its way: a message is not sent before it arrived. */
		uploading: travelling > 0,
		/**
		 * The draft's pictures, as many and as large as they are: they count as its files. A draft
		 * opened again has them once the work is loaded (`adopt`); the Worker holds the limits.
		 */
		count: () => parts.current.size,
		bytes: () => [...parts.current.values()].reduce((sum, part) => sum + part.size, 0),
		reset,
		carry,
	};
}
