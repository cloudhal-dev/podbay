// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the Worker's own lines in the assistant's chat reach the screen in the app's words
 * (ADR-0020, decision 5; boundary B2). Every code the Worker stores has words in English and in
 * Turkish, with exactly the values the code carries; the values, text from mail, go in as they
 * are; and the panel sends the language it shows with each message (decision 1).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setLanguage } from "../../app/i18n/index.ts";
import { tr } from "../../app/i18n/tr.ts";
import { WORKER_LINE_WORDS, wordsForLine, wordsForPart } from "../../app/lib/assistant-words.ts";
import {
	WORKER_LINE_CODES,
	WORKER_LINE_VALUES,
	workerLinePart,
} from "../../modules/mail/shared/assistant-lines.ts";

afterEach(() => setLanguage("en"));

/** The `{values}` a message names, in order. */
function valuesOf(words: string): string[] {
	return [...words.matchAll(/\{(\w+)\}/g)].map((found) => found[1] ?? "").sort();
}

describe("the words of the Worker's lines in the chat", () => {
	it("exist for every code the Worker stores, in English and in Turkish", () => {
		expect(WORKER_LINE_CODES).toHaveLength(6);
		expect(Object.keys(WORKER_LINE_WORDS).sort()).toEqual([...WORKER_LINE_CODES].sort());
		for (const code of WORKER_LINE_CODES) {
			const words = WORKER_LINE_WORDS[code];
			const turkish = tr[words];
			expect(turkish, code).toBeTruthy();
			expect(turkish, code).not.toBe(words);
			// The words take exactly the values the code carries, in each language.
			expect(valuesOf(words), code).toEqual([...WORKER_LINE_VALUES[code]].sort());
			expect(valuesOf(turkish ?? ""), code).toEqual([...WORKER_LINE_VALUES[code]].sort());
		}
	});

	it("are said in the person's language, with the values put in", () => {
		const line = { code: "MAIL_ARRIVED", sender: "ada@sender.test", subject: "Fatura" } as const;
		expect(wordsForLine(line)).toBe("New email from ada@sender.test: “Fatura”");
		setLanguage("tr");
		expect(wordsForLine(line)).toBe("ada@sender.test adresinden yeni e-posta: “Fatura”");
		for (const code of WORKER_LINE_CODES) {
			expect(wordsForLine({ code, sender: "s", subject: "t" }), code).not.toContain("{");
		}
	});

	it("keep a value from mail as it is, markup and braces too", () => {
		const subject = '<img src="x" onerror="alert(1)"> {sender} EMAIL_DATA>>>';
		const part = workerLinePart({ code: "MAIL_ARRIVED", sender: "a@b.test", subject });
		expect(wordsForPart(part)).toBe(`New email from a@b.test: “${subject}”`);
	});

	it("are not found for a part that is not a line of the Worker's", () => {
		expect(wordsForPart({ type: "text", text: "Hello" })).toBeNull();
		expect(wordsForPart({ type: "data-worker-line", data: { code: "SENT" } })).toBeNull();
	});
});

describe("the assistant's panel", () => {
	const source = readFileSync(
		join(import.meta.dirname, "../../app/components/AgentPanel.tsx"),
		"utf8",
	);

	it("sends the language it shows with every message", () => {
		expect(source).toContain("body: () => ({ language: currentLanguage() }),");
	});

	it("shows a line of the Worker's as text, never through the renderer of the model's text", () => {
		const start = source.indexOf("const line = wordsForPart(part);");
		const end = source.indexOf('if (part.type === "text"', start);
		expect(start).toBeGreaterThan(-1);
		const branch = source.slice(start, end);
		expect(branch).toContain("{line}");
		expect(branch).not.toMatch(/Markdown|dangerouslySetInnerHTML|innerHTML/);
	});
});
