// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: which mailbox a page shows, as Open on the note of a message put aside asks it
 * (ADR-0038). A mailbox is named by an address with an `@`, which a page's address may hold as
 * `%40`; the same mailbox must be recognised whichever form each side holds, and another
 * mailbox never.
 */
import { describe, expect, it } from "vitest";
import { mailboxOfPath, sameMailbox } from "../../modules/mail/app/lib/mailbox-path.ts";

describe("the mailbox a page shows", () => {
	it("is read from the path, decoded", () => {
		expect(mailboxOfPath("/mailbox/inbox%40example.com/emails/inbox")).toBe("inbox@example.com");
		expect(mailboxOfPath("/mailbox/inbox@example.com/emails/draft")).toBe("inbox@example.com");
		expect(mailboxOfPath("/mailbox/inbox%40example.com")).toBe("inbox@example.com");
		expect(mailboxOfPath("/mailbox/inbox%40example.com/settings")).toBe("inbox@example.com");
	});

	it("is none outside a mailbox", () => {
		for (const path of ["/", "/mailboxes", "/account", "/mailbox", "/mailbox/", "/x/mailbox/a"]) {
			expect(mailboxOfPath(path), path).toBeNull();
		}
	});

	it("keeps a segment that is not validly encoded as it is", () => {
		expect(mailboxOfPath("/mailbox/in%E0box/emails/inbox")).toBe("in%E0box");
	});
});

describe("the same mailbox", () => {
	it("is recognised whichever form and case each side holds", () => {
		expect(sameMailbox("inbox@example.com", "inbox@example.com")).toBe(true);
		expect(sameMailbox("inbox%40example.com", "inbox@example.com")).toBe(true);
		expect(sameMailbox("inbox@example.com", "inbox%40example.com")).toBe(true);
		expect(sameMailbox("Inbox@Example.COM", "inbox%40example.com")).toBe(true);
	});

	it("is never another mailbox, or nothing", () => {
		expect(sameMailbox("inbox@example.com", "second@example.com")).toBe(false);
		expect(sameMailbox("inbox@example.com", "inbox@example.org")).toBe(false);
		expect(sameMailbox("inbox@example.com", "inbox%40example.com.evil.test")).toBe(false);
		expect(sameMailbox(null, "inbox@example.com")).toBe(false);
		expect(sameMailbox("inbox@example.com", undefined)).toBe(false);
		expect(sameMailbox("", "")).toBe(false);
	});
});
