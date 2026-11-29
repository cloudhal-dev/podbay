// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Where a long address may go on to a second row (#52): after its `@`, and before each dot of
 * its domain, so `someone@mail.example.com` breaks as `someone@` `mail` `.example` `.com` and
 * never in the middle of a word while there is a better place. The parts, joined, are the text
 * as it was; text without an address in it is one part. What is still too long for its row
 * breaks anywhere (`wrap-anywhere`), so nothing is cut off.
 */
export function addressBreaks(text: string): string[] {
	const at = text.lastIndexOf("@");
	if (at <= 0 || at === text.length - 1) return [text];
	const [first, ...rest] = text.slice(at + 1).split(".");
	return [text.slice(0, at + 1), first, ...rest.map((label) => `.${label}`)].filter(
		(part) => part !== "",
	);
}
