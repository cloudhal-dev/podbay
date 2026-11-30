/**
 * ADR-0042: the pure rules of a recovery address and a reset (the address, the code, the token,
 * the caps), the words of the two notices, and that mail still leaves by one call.
 */
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { noticeAddress } from "../../modules/mail/worker/lib/notice-sender.ts";
import { REFUSED_AUTH_PATHS } from "../../packages/auth/fresh.ts";
import { NOTICE_WORDS, noticeLanguage, noticeWords } from "../../packages/auth/notice-words.ts";
import {
	instanceDomains,
	isInside,
	NOTICE_CAPS,
	newProofCode,
	newResetToken,
	PROOF_DIGITS,
	PROOF_LABEL,
	PROOF_MINUTES,
	PROOF_TRIES,
	proofHash,
	RECIPIENT_CODES,
	RESET_MINUTES,
	typedCode,
} from "../../packages/auth/reset.ts";
import { LEAVING, NOTICE_CALLER, senderProblems } from "../../scripts/checks/sender.ts";

describe("the numbers of the record", () => {
	it("are written out", () => {
		expect(PROOF_DIGITS).toBe(8);
		expect(PROOF_MINUTES).toBe(15);
		expect(PROOF_TRIES).toBe(5);
		expect(RESET_MINUTES).toBe(30);
		expect(NOTICE_CAPS).toEqual({ perAccountDay: 3, perInstanceHour: 10 });
	});
});

describe("the address", () => {
	const domains = instanceDomains(" Example.com, mail.example.org ,,");

	it("reads the instance's domains in lower case", () => {
		expect(domains).toEqual(["example.com", "mail.example.org"]);
	});

	it("is inside Podbay by its domain alone, whatever the mailbox", () => {
		expect(isInside("anyone@example.com", domains)).toBe(true);
		expect(isInside("nobody-at-all@MAIL.example.org", domains)).toBe(true);
		expect(isInside("me@elsewhere.test", domains)).toBe(false);
		// A subdomain is another domain.
		expect(isInside("me@sub.example.com", domains)).toBe(false);
	});

	it("is mailed from NOTICE_FROM only when that is an address on one of the domains", () => {
		expect(noticeAddress({ NOTICE_FROM: "", DOMAINS: "example.com" })).toBeNull();
		expect(noticeAddress({ DOMAINS: "example.com" })).toBeNull();
		expect(noticeAddress({ NOTICE_FROM: "not an address", DOMAINS: "example.com" })).toBeNull();
		expect(
			noticeAddress({ NOTICE_FROM: "notices@elsewhere.test", DOMAINS: "example.com" }),
		).toBeNull();
		expect(noticeAddress({ NOTICE_FROM: " Notices@Example.com ", DOMAINS: "example.com" })).toBe(
			"notices@example.com",
		);
	});
});

describe("the code", () => {
	it("is eight digits, every one of them a digit", () => {
		for (let i = 0; i < 2000; i++) expect(newProofCode()).toMatch(/^\d{8}$/);
	});

	it("is read as typed, with spaces and dashes, and nothing else", () => {
		expect(typedCode("1234 5678")).toBe("12345678");
		expect(typedCode(" 1234-5678 ")).toBe("12345678");
		expect(typedCode("1234567")).toBeNull();
		expect(typedCode("123456789")).toBeNull();
		expect(typedCode("1234567a")).toBeNull();
	});

	it("is kept as an HMAC of a label of this use, the person and the code, and never as itself", async () => {
		const secret = "s".repeat(32);
		const kept = await proofHash(secret, "user-1", "12345678");
		expect(kept).toBe(
			createHmac("sha256", secret).update(`${PROOF_LABEL}\nuser-1\n12345678`).digest("hex"),
		);
		expect(kept).not.toContain("12345678");
		expect(kept).not.toBe(createHmac("sha256", secret).update("user-1\n12345678").digest("hex"));
		expect(await proofHash(secret, "user-2", "12345678")).not.toBe(kept);
	});
});

describe("the token", () => {
	it("is 256 random bits, as letters a path and a fragment take", () => {
		const token = newResetToken();
		expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(newResetToken()).not.toBe(token);
	});
});

describe("the notices", () => {
	const until = new Date("2026-12-01T10:30:00.000Z");

	it("are in the person's language, English when they left it to their device", () => {
		expect(noticeLanguage("tr")).toBe("tr");
		expect(noticeLanguage("en")).toBe("en");
		expect(noticeLanguage("system")).toBe("en");
		expect(noticeLanguage(undefined)).toBe("en");
	});

	it("have every message in every language, with the same values in the same places", () => {
		const shape = (lines: readonly string[]) =>
			lines.map((line) => [...line.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).join(","));
		for (const kind of ["proof", "reset"] as const) {
			expect(shape(NOTICE_WORDS.tr[kind].lines)).toEqual(shape(NOTICE_WORDS.en[kind].lines));
		}
	});

	it("carry the code or the link and the time, and no address and no name", () => {
		const proof = noticeWords("proof", "en", { code: "12345678", until });
		expect(proof.text).toContain("12345678");
		expect(proof.text).toContain("UTC");
		const link = "https://podbay.test/reset#abc_DEF-123";
		const reset = noticeWords("reset", "tr", { link, until });
		expect(reset.text).toContain(link);
		expect(reset.html).toContain(`href="${link}"`);
		for (const words of [proof, reset]) {
			expect(`${words.subject} ${words.text} ${words.html}`).not.toContain("@");
			expect(words.text).not.toMatch(/\{\w+\}/);
		}
	});

	it("escape what they put into the HTML", () => {
		const words = noticeWords("reset", "en", { link: `https://x.test/reset#"><b>`, until });
		expect(words.html).not.toContain("<b>");
		expect(words.html).toContain("&quot;&gt;&lt;b&gt;");
	});

	it("mark an address unreachable only for the service's codes about the recipient", () => {
		expect([...RECIPIENT_CODES].sort()).toEqual([
			"E_RECIPIENT_NOT_ALLOWED",
			"E_RECIPIENT_PLAN_RESTRICTED",
			"E_RECIPIENT_SUPPRESSED",
		]);
	});
});

describe("Better Auth's own reset", () => {
	it("is refused, so the reset to a recovery address is the one way", () => {
		for (const path of ["/request-password-reset", "/reset-password", "/reset-password/:token"]) {
			expect(REFUSED_AUTH_PATHS.has(path), path).toBe(true);
		}
	});
});

describe("mail still leaves by one call", () => {
	const source = readFileSync(LEAVING, "utf8");

	it("the file that lets it leave keeps one read of the binding and one call of the adapter", () => {
		expect(senderProblems(LEAVING, source)).toEqual([]);
	});

	it("a notice leaves through that one call, and reads the binding nowhere else", () => {
		const notice = /export async function leaveNotice[\s\S]*?\n\}\n/.exec(source)?.[0] ?? "";
		expect(notice).toContain("handTo(");
		expect(notice).toContain("takePlace(");
		expect(notice).not.toMatch(/\.EMAIL\b/);
		expect(notice).not.toMatch(/\bsendEmail\s*\(/);
	});

	it("a second call of the adapter for notices would be refused", () => {
		const second = `${source}\nexport const again = (env: { EMAIL: SendEmail }) => sendEmail(env.EMAIL, {} as never);\n`;
		expect(senderProblems(LEAVING, second).length).toBeGreaterThan(0);
		const elsewhere = "export const notice = (env: { EMAIL: SendEmail }) => env.EMAIL.send({});";
		expect(senderProblems("apps/podbay/workers/routes/reset.ts", elsewhere).length).toBeGreaterThan(
			0,
		);
	});
	it("a notice comes from the address it reads itself, never from one its caller gives", () => {
		const notice = /export async function leaveNotice[\s\S]*?\n\}\n/.exec(source)?.[0] ?? "";
		expect(notice).toContain("await noticeSender(env)");
		expect(notice).toMatch(/from,\n/);
		expect(notice).not.toMatch(/notice\.from\b/);
		const shape = /export interface Notice \{[\s\S]*?\n\}/.exec(source)?.[0] ?? "";
		expect(shape).not.toMatch(/\bfrom\b/);
	});

	it("is asked for by the reset routes alone", () => {
		expect(NOTICE_CALLER).toBe("apps/podbay/workers/routes/reset.ts");
		const call =
			'await leaveNotice(env, { kind: "reset", to: "x", subject: "", text: "", html: "" });';
		expect(senderProblems(NOTICE_CALLER, call)).toEqual([]);
		for (const file of [
			"apps/podbay/workers/routes/account.ts",
			"modules/mail/worker/routes/mailboxes.ts",
			"apps/podbay/workers/app.ts",
		]) {
			expect(senderProblems(file, call), file).toEqual([
				`${file}: asks for a notice to leave; only ${NOTICE_CALLER} may (ADR-0042)`,
			]);
		}
		// Named again in the file that defines it, it is refused there too.
		expect(senderProblems(LEAVING, `${source}\n${call}\n`).length).toBeGreaterThan(0);
		// The real files keep the rule.
		expect(senderProblems(NOTICE_CALLER, readFileSync(NOTICE_CALLER, "utf8"))).toEqual([]);
	});
});
