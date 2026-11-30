// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The pictures of one open message (ADR-0028). Nothing is fetched until the reader asks to see
 * a picture, and then only that one (decision 2, option D). The bytes are held in memory while
 * the message stays open and nowhere else: no query cache, no storage (decision 5).
 *
 * Two kinds of `blob:` address are made from them, and each is revoked:
 * - the viewer's, one at a time, when the viewer steps away from it or closes;
 * - a chip's small picture (decision 7), when the message closes or another one opens, which
 *   is when the component that holds this hook goes away.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { attachmentUrl } from "../lib/attachments";
import type { Attachment } from "../types/index";

export type HeldPicture =
	| { readonly state: "loading" }
	| { readonly state: "refused" }
	| { readonly state: "ready"; readonly blob: Blob; readonly small: string };

export interface Pictures {
	/** What is held of each picture the reader asked for, by attachment id. */
	readonly held: ReadonlyMap<string, HeldPicture>;
	/** The place in `offered` of the picture the viewer shows, or null when it is closed. */
	readonly at: number | null;
	/** The viewer's address of that picture, once its bytes are there and were accepted. */
	readonly viewerUrl: string | null;
	/** Opens the viewer at a picture, or steps to one; fetches it when it was never asked for. */
	readonly show: (index: number) => void;
	readonly close: () => void;
}

export function usePictures(
	mailboxId: string,
	emailId: string,
	offered: readonly Attachment[],
): Pictures {
	const [held, setHeld] = useState<ReadonlyMap<string, HeldPicture>>(() => new Map());
	const [at, setAt] = useState<number | null>(null);
	const [viewerUrl, setViewerUrl] = useState<string | null>(null);
	const asked = useRef(new Set<string>());
	const smallUrls = useRef(new Set<string>());
	const controller = useRef<AbortController | null>(null);

	// The message closes (or another opens): what is on its way stops, every address goes.
	useEffect(() => {
		const stop = new AbortController();
		controller.current = stop;
		const urls = smallUrls.current;
		return () => {
			stop.abort();
			for (const url of urls) URL.revokeObjectURL(url);
			urls.clear();
		};
	}, []);

	const put = useCallback((id: string, picture: HeldPicture) => {
		setHeld((before) => new Map(before).set(id, picture));
	}, []);

	const show = useCallback(
		(index: number) => {
			const picture = offered[index];
			if (picture === undefined) return;
			setAt(index);
			if (asked.current.has(picture.id)) return;
			asked.current.add(picture.id);
			put(picture.id, { state: "loading" });
			const signal = controller.current?.signal;
			// The check of a picture's bytes loads when a picture is first shown (rule D13).
			void import("../lib/pictures")
				.then(({ fetchPicture }) =>
					fetchPicture(attachmentUrl(mailboxId, emailId, picture.id), picture, signal),
				)
				.then((blob) => {
					if (signal?.aborted) return;
					if (blob === null) {
						put(picture.id, { state: "refused" });
						return;
					}
					const small = URL.createObjectURL(blob);
					smallUrls.current.add(small);
					put(picture.id, { state: "ready", blob, small });
				});
		},
		[mailboxId, emailId, offered, put],
	);

	const close = useCallback(() => setAt(null), []);

	// The viewer's own address, for the picture it shows and for as long as it shows it.
	const current = at === null ? undefined : offered[at];
	const shown = current === undefined ? undefined : held.get(current.id);
	const blob = shown?.state === "ready" ? shown.blob : null;
	useEffect(() => {
		if (blob === null) {
			setViewerUrl(null);
			return;
		}
		const url = URL.createObjectURL(blob);
		setViewerUrl(url);
		return () => {
			URL.revokeObjectURL(url);
			setViewerUrl(null);
		};
	}, [blob]);

	return { held, at, viewerUrl, show, close };
}
