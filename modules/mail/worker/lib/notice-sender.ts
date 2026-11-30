// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The address the instance's own mail comes from (ADR-0042, question 4): the variable
 * `NOTICE_FROM`, an address on one of the instance's domains that is no mailbox's. While it is not
 * set, is not such an address, or a mailbox has it, nothing is offered and nothing is mailed:
 * a notice never leaves from a mailbox's address, where a reply to it would be filed and read by
 * the mailbox's members. A mailbox is never made at it (`routes/mailboxes.ts`).
 */
import { z } from "zod";

const Address = z.string().trim().toLowerCase().email().max(254);

/** `NOTICE_FROM` as an address on one of `DOMAINS`, or null. Asks nothing of the index. */
export function noticeAddress(env: { NOTICE_FROM?: string; DOMAINS?: string }): string | null {
	const parsed = Address.safeParse(env.NOTICE_FROM ?? "");
	if (!parsed.success) return null;
	const domains = (env.DOMAINS ?? "")
		.split(",")
		.map((domain) => domain.trim().toLowerCase())
		.filter(Boolean);
	const domain = parsed.data.slice(parsed.data.lastIndexOf("@") + 1);
	return domains.includes(domain) ? parsed.data : null;
}

/** The address notices leave from, or null when there is none: also when a mailbox has it. */
export async function noticeSender(env: {
	NOTICE_FROM?: string;
	DOMAINS?: string;
	DB: D1Database;
}): Promise<string | null> {
	const address = noticeAddress(env);
	if (address === null) return null;
	const mailbox = await env.DB.prepare(
		`select 1 as "present" from "mailboxes" where "address" = ?1`,
	)
		.bind(address)
		.first<{ present: number }>();
	return mailbox === null ? address : null;
}
