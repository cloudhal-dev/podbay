// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: a refusal reaches a screen in the app's words, never in the Worker's English (#39).
 * Every code the Worker can send (the one list, `apps/podbay/shared/refusals.ts`) has words in
 * English and in Turkish, in exactly one of two tables: mail's, for mail's codes, with mail's
 * catalog, and the shell's, for every other, with the shell's catalog (ADR-0018, decision 8).
 * Every code a Worker file writes is on that list; and an answer is shown by its code, or in the
 * words of the place it happened, whatever its `error`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setLanguage, t } from "../../apps/podbay/app/i18n/index.ts";
import { tr as shellTr } from "../../apps/podbay/app/i18n/tr.ts";
import { REFUSAL_WORDS } from "../../apps/podbay/app/lib/refusal-words.ts";
import { REFUSAL_CODES } from "../../apps/podbay/shared/refusals.ts";
import { tr as mailTr } from "../../modules/mail/app/i18n/tr.ts";
import { MAIL_REFUSAL_WORDS } from "../../modules/mail/app/lib/refusal-words.ts";
// Each part hands the app's requests its words when it loads: the shell's above, mail's here.
import "../../modules/mail/app/services/api.ts";
import { wordsForCode } from "../../packages/client/refusals.ts";
import { ApiError, refusalWords, Said } from "../../packages/client/requests.ts";

afterEach(() => setLanguage("en"));

/** Each code's words, from the one table that has them, and that table's catalog. */
const TABLES: readonly [Readonly<Record<string, string>>, Readonly<Record<string, string>>][] = [
	[REFUSAL_WORDS, shellTr],
	[MAIL_REFUSAL_WORDS, mailTr],
];
function wordsOf(code: string): {
	words: string | undefined;
	catalog: Readonly<Record<string, string>>;
} {
	const found = TABLES.filter(([table]) => Object.hasOwn(table, code));
	expect(found.length, `${code} is in exactly one table`).toBe(1);
	const [table, catalog] = found[0] ?? [{}, {}];
	return { words: table[code], catalog };
}

/** Every TypeScript file under a directory, by its path from the repository. */
function filesUnder(dir: string): string[] {
	return readdirSync(dir, { recursive: true, encoding: "utf8" })
		.filter((name) => name.endsWith(".ts"))
		.map((name) => join(dir, name));
}

/** The codes a file of the Worker writes as text: `code: "…"`, with a choice of two on one line. */
function codesWritten(source: string): string[] {
	const found: string[] = [];
	for (const line of source.split("\n")) {
		const at = line.search(/\bcode:\s/);
		if (at === -1 || /^\s*(\/\/|\*)/.test(line)) continue;
		for (const match of line.slice(at).matchAll(/"([A-Z][A-Z0-9_]*)"/g)) found.push(match[1] ?? "");
	}
	return found;
}

const WORKER_DIRS = ["apps/podbay/workers", "modules/mail/worker", "packages"];

describe("the words of a refusal", () => {
	it("exist for every code the Worker can send, in English and in Turkish", () => {
		expect(REFUSAL_CODES.length).toBeGreaterThan(40);
		for (const code of REFUSAL_CODES) {
			const { words, catalog } = wordsOf(code);
			expect(words, code).toBeTruthy();
			const turkish = catalog[words ?? ""];
			expect(turkish, `${code}: ${words}`).toBeTruthy();
			expect(turkish, code).not.toBe(words);
		}
		// Nothing in the tables that the Worker no longer sends.
		expect([...Object.keys(REFUSAL_WORDS), ...Object.keys(MAIL_REFUSAL_WORDS)].sort()).toEqual(
			[...REFUSAL_CODES].sort(),
		);
	});

	it("are what the app shows in the person's language", () => {
		setLanguage("tr");
		for (const code of REFUSAL_CODES) {
			const { words = "" } = wordsOf(code);
			expect(wordsForCode(code), code).toBe(
				t(words, {
					length: 64,
					filters: 100,
					blocked: 500,
					images: 500,
					trusted: 500,
					characters: 120,
					templates: 50,
					aliases: 20,
				}),
			);
			expect(wordsForCode(code), code).not.toContain("{");
		}
	});

	it("cover every code a Worker file writes", () => {
		const known = new Set<string>(REFUSAL_CODES);
		const written = new Map<string, string>();
		for (const dir of WORKER_DIRS) {
			for (const file of filesUnder(dir)) {
				for (const code of codesWritten(readFileSync(file, "utf8"))) written.set(code, file);
			}
		}
		// The reader does see the codes in the files: the guard's, the shell's and mail's.
		for (const code of ["UNAUTHORIZED", "LAST_OWNER", "LABEL_EXISTS"]) {
			expect(written.has(code), code).toBe(true);
		}
		const unknown = [...written].filter(([code]) => !known.has(code));
		expect(
			unknown,
			"a code with no words in the app: add it to apps/podbay/shared/refusals.ts",
		).toEqual([]);
	});

	it("reads a code written as text, and only one", () => {
		expect(
			codesWritten(
				[
					'return c.json({ error: "Not found", code: "NOT_FOUND" }, 404);',
					'\t\tcode: decision === "forbidden" ? "FORBIDDEN" : "NOT_FOUND",',
					"\tcode: RULE_CODES.invalid,",
					'// code: "IN_A_COMMENT"',
					'const e = { error: "No code here" };',
				].join("\n"),
			),
		).toEqual(["NOT_FOUND", "FORBIDDEN", "NOT_FOUND"]);
	});
});

describe("a refusal shown to a person", () => {
	it("says the app's words for its code, never the Worker's English", () => {
		setLanguage("tr");
		const refused = new ApiError(409, {
			error: "A label with this name already exists.",
			code: "LABEL_EXISTS",
		});
		expect(refused.message).toBe("Bu adla bir etiket zaten var.");
		expect(refusalWords(refused, t("The label could not be saved."))).toBe(
			"Bu adla bir etiket zaten var.",
		);
	});

	it("says the words of the place it happened for an answer without a known code", () => {
		setLanguage("tr");
		const fallback = t("The label could not be saved.");
		const english = "Something the Worker said in English";
		const without = new ApiError(500, { error: english });
		const unknown = new ApiError(400, { error: english, code: "SOMETHING_NEW" });
		for (const failure of [without, unknown, new TypeError("Failed to fetch"), english]) {
			expect(refusalWords(failure, fallback)).toBe(fallback);
		}
		// Without words of its own, the one sentence for any failure; its message is the same.
		expect(refusalWords(without)).toBe("Bu işlem yapılamadı. Yeniden deneyin.");
		expect(without.message).toBe("Bu işlem yapılamadı. Yeniden deneyin.");
		expect(unknown.message).not.toContain(english);
	});

	it("says the app's own sentence as it is, when the app stopped something itself", () => {
		setLanguage("tr");
		const own = t("{name} could not be taken out of the message, so it was not sent. Try again.", {
			name: "notes.txt",
		});
		expect(refusalWords(new Said(own), t("Failed to send email."))).toBe(own);
		// A plain error never carries words to a person: it may hold anyone's English.
		expect(refusalWords(new Error(own), t("Failed to send email."))).toBe(
			t("Failed to send email."),
		);
	});
});
