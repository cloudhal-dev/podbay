// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The app's words for a refusal of the Worker (#39), from every part that has some: the shell
 * for the codes every route may answer with and its own routes', each module for its own
 * (ADR-0018, decision 8: each part keeps its words). A package has no words: each part hands
 * its own here once, when it loads, and a refusal is said in the words of the part that knows
 * its code. Each code belongs to one part (`test/unit/refusal-words.test.ts`).
 */

/** What one part of the app says of the refusals it knows. */
export interface RefusalWords {
	/** The part's words for a code, in the person's language, or `null` for a code it does not know. */
	readonly forCode: (code: string) => string | null;
	/** The one sentence for a failure nothing more is known of, in the person's language. */
	readonly fallback?: () => string;
}

const parts: RefusalWords[] = [];

/** A part of the app hands in its words for the refusals it knows, once, when it loads. */
export function sayRefusals(words: RefusalWords): void {
	if (!parts.includes(words)) parts.push(words);
}

/** The app's words for the code of a refusal, or `null` for a code no part has words for. */
export function wordsForCode(code: unknown): string | null {
	if (typeof code !== "string") return null;
	for (const part of parts) {
		const words = part.forCode(code);
		if (words !== null) return words;
	}
	return null;
}

/** The one sentence for a failure nothing more is known of, as the first part that gave one says it. */
export function somethingFailed(): string {
	for (const part of parts) if (part.fallback) return part.fallback();
	return "";
}
