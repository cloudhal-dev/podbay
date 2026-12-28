// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The words of the audit log in the app (#11): every kind has a name and a sentence in both
 * languages, every value a sentence names is put in, and a person or a mailbox whose row says
 * nothing about them is named in words, never as an id.
 */
import { afterEach, describe, expect, it } from "vitest";
import { setLanguage, t } from "../../apps/podbay/app/i18n/index.ts";
import { auditSentence, KIND_LABEL } from "../../apps/podbay/app/lib/audit-words.ts";
import { AUDIT_KINDS, type AuditRow } from "../../apps/podbay/shared/audit.ts";

afterEach(() => setLanguage("en"));

const ada = { id: "user-1", name: "Ada", email: "ada@example.com" };
const bo = { id: "user-2", name: "Bo", email: "bo@example.com" };

/** A row of each kind, with every field its kind can carry. */
function rowOf(action: (typeof AUDIT_KINDS)[number]): AuditRow {
	const base = { id: `id-${action}`, at: "2026-11-29T10:00:00.000Z", action, actor: ada };
	if (
		action === "setup.owner_created" ||
		action.startsWith("recovery.") ||
		action.startsWith("recovery_address.") ||
		action.startsWith("reset.") ||
		action.startsWith("person.")
	) {
		return { ...base, target: { kind: "person", person: bo }, detail: {} };
	}
	if (action.startsWith("invitation.")) {
		return { ...base, target: { kind: "invitation", email: "new@example.com" }, detail: {} };
	}
	if (action.startsWith("key.")) return { ...base, target: { kind: "key" }, detail: {} };
	return {
		...base,
		target: { kind: "mailbox", address: "desk@example.com" },
		detail: { person: bo, role: "sender", conversations: 3 },
	};
}

describe("the words of the audit log", () => {
	it("name every kind, in English and in Turkish", () => {
		expect(Object.keys(KIND_LABEL).sort()).toEqual([...AUDIT_KINDS].sort());
		setLanguage("tr");
		for (const kind of AUDIT_KINDS) {
			expect(t(KIND_LABEL[kind]), kind).not.toBe(KIND_LABEL[kind]);
		}
	});

	it("say each row in a sentence with every value put in, in both languages", () => {
		for (const language of ["en", "tr"] as const) {
			setLanguage(language);
			for (const kind of AUDIT_KINDS) {
				const sentence = auditSentence(rowOf(kind));
				expect(sentence, `${language} ${kind}`).not.toMatch(/[{}]/);
				expect(sentence, `${language} ${kind}`).not.toContain("user-");
			}
		}
		setLanguage("en");
		expect(auditSentence(rowOf("membership.set"))).toBe(
			"ada@example.com made bo@example.com a sender of desk@example.com",
		);
		expect(auditSentence(rowOf("mailbox.bulk"))).toBe(
			"ada@example.com changed 3 conversations in desk@example.com at once",
		);
	});

	it("say who when the account is gone, and the operator when nobody signed in did it", () => {
		const gone = { id: "user-9", name: null, email: null };
		expect(auditSentence({ ...rowOf("mailbox.deleted"), actor: gone })).toBe(
			"A person whose account is gone deleted desk@example.com",
		);
		expect(
			auditSentence({ ...rowOf("recovery.issued"), actor: null, detail: { byOperator: true } }),
		).toBe("The operator made a recovery link for bo@example.com");
		expect(
			auditSentence({
				...rowOf("membership.removed"),
				detail: { person: gone, self: false },
			}),
		).toBe("ada@example.com removed a person whose account is gone from desk@example.com");
	});
});
