// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The pictures the writing window holds the bytes of (ADR-0044, decision 14), by content id.
 * The editor draws a picture of the text only from here: the file just uploaded, or the draft's
 * picture fetched through the attachment route and checked as ADR-0028 checks it. Each is shown
 * as a `blob:` address made here and revoked when the message is done with; the editor's markup
 * holds `cid:` only, so a draft never holds a `blob:` address.
 */
export class PictureShelf {
	readonly #urls = new Map<string, string>();
	readonly #watchers = new Map<string, Set<(url: string | null) => void>>();

	/** Holds checked bytes for a content id, in place of any held before. */
	put(contentId: string, picture: Blob): void {
		const id = contentId.toLowerCase();
		const before = this.#urls.get(id);
		const url = URL.createObjectURL(picture);
		this.#urls.set(id, url);
		for (const watcher of this.#watchers.get(id) ?? []) watcher(url);
		if (before !== undefined) URL.revokeObjectURL(before);
	}

	/** The address of a picture's bytes, or `null` while none are held. */
	url(contentId: string): string | null {
		return this.#urls.get(contentId.toLowerCase()) ?? null;
	}

	/** Calls `watcher` with the address now and each time it changes; gives the way to stop. */
	watch(contentId: string, watcher: (url: string | null) => void): () => void {
		const id = contentId.toLowerCase();
		const set = this.#watchers.get(id) ?? new Set();
		set.add(watcher);
		this.#watchers.set(id, set);
		watcher(this.url(id));
		return () => {
			set.delete(watcher);
			if (set.size === 0) this.#watchers.delete(id);
		};
	}

	/** Lets go of every picture: each address is revoked, and what shows one shows none. */
	clear(): void {
		const urls = [...this.#urls.entries()];
		this.#urls.clear();
		for (const [id] of urls) for (const watcher of this.#watchers.get(id) ?? []) watcher(null);
		for (const [, url] of urls) URL.revokeObjectURL(url);
	}
}

/** The content id a `cid:` source names, or `null` for any other source. */
export function cidOf(source: string | null | undefined): string | null {
	const plain = (source ?? "").trim();
	if (!/^cid:/i.test(plain)) return null;
	const id = plain.slice(4).replace(/^<|>$/g, "").toLowerCase();
	return id === "" ? null : id;
}
