// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: which mailbox a page shows, as Open on the note of a message put aside asks it
 * (ADR-0038): the id in the page's path (ADR-0049), and none outside a mailbox.
 */
import { describe, expect, it } from "vitest";
import { mailboxOfPath } from "../../modules/mail/app/lib/mailbox-path.ts";

const ID = "mbx_11111111-2222-4333-8444-555555555555";

describe("the mailbox a page shows", () => {
	it("is the id in its path", () => {
		for (const rest of ["/emails/inbox", "/emails/draft", "/settings", "/", ""])
			expect(mailboxOfPath(`/mailbox/${ID}${rest}`), rest).toBe(ID);
	});

	it("is none outside a mailbox", () => {
		for (const path of ["/", "/mailboxes", "/account", "/mailbox", "/mailbox/", "/x/mailbox/a"])
			expect(mailboxOfPath(path), path).toBeNull();
	});
});
