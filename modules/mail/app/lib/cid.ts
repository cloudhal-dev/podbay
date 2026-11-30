// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/** The content id a `cid:` source names, in lower case, or `null` for any other source. */
export function cidOf(source: string | null | undefined): string | null {
	const plain = (source ?? "").trim();
	if (!/^cid:/i.test(plain)) return null;
	const id = plain.slice(4).replace(/^<|>$/g, "").toLowerCase();
	return id === "" ? null : id;
}
