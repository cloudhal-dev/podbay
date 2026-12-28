// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The addresses of a mailbox, for someone who manages the instance (ADR-0036, decision 7): a
 * mailbox's own address and its aliases, what the instance was told and has seen of each, and
 * giving and taking an alias.
 *
 * - `GET /api/v1/registry/mailboxes/:mailbox/addresses`: the addresses (decision 12).
 * - `POST …/addresses` with `{ address }`: gives the mailbox an alias.
 * - `DELETE …/addresses` with `{ address }`: takes an alias from it.
 *
 * The guard has already checked the right: `instance.manage` for all three, and fresh proof for
 * the two writes (the route table). These are routes of the instance, beside the registry, not
 * of a mailbox: the person reaches no mail and no storage of the mailbox here, and gets no
 * membership (decision 7). The mailbox is named by its id, and an address, its own or an
 * alias, is only ever in a body (ADR-0049). Each change is a line of the audit record the mailbox's owners read.
 *
 * An alias reaches the mailbox only once the platform sends mail for it to the Worker: a
 * catch-all of its domain or a rule for the address, which the deployer makes (decision 11).
 * Nothing here makes or checks a routing rule, and nothing here says that an address works.
 */
import { isMailboxId } from "@podbay/contract/mailbox-id";
import { Hono } from "hono";
import { z } from "zod";
import {
	ADDRESS_CODES,
	type AddressesAnswer,
	ALIAS_LIMITS,
	type AliasGiven,
	aliasRefusal,
	configuredDomains,
} from "../../shared/addresses";
import { MAIL_CODES } from "../../shared/refusals";
import type { MailEnv } from "../env";
import { addressViews, giveAlias, isMemberOf, takeAlias } from "../lib/addresses";
import { mailboxById } from "../lib/mailbox-rpc";

const R = "/api/v1/registry/mailboxes/:mailbox/addresses";

/**
 * What these routes take from the guard: the signed-in person, and nothing of a mailbox. So the
 * file needs nothing of sign-in and access (`@podbay/auth`).
 */
type Guarded = { Bindings: MailEnv; Variables: { user: { readonly id: string } } };

export const addresses = new Hono<Guarded>();

const AddressBody = z.object({ address: z.string().max(254) }).strict();

const NOT_FOUND = { error: "Not found", code: "NOT_FOUND" } as const;
const REFUSED = {
	address: [{ error: "Not a valid address for an alias", code: MAIL_CODES.address }, 400],
	domain: [
		{ error: "This instance does not handle mail for that domain", code: MAIL_CODES.domain },
		400,
	],
	not_listed: [
		{
			error: "Addresses are restricted to configured EMAIL_ADDRESSES",
			code: MAIL_CODES.notListed,
		},
		403,
	],
	taken: [{ error: "That address is already a mailbox's", code: ADDRESS_CODES.taken }, 409],
	full: [
		{
			error: `A mailbox has at most ${ALIAS_LIMITS.perMailbox} aliases`,
			code: ADDRESS_CODES.tooMany,
		},
		409,
	],
	own: [
		{ error: "The mailbox's own address is neither removed nor changed", code: ADDRESS_CODES.own },
		409,
	],
	not_alias: [
		{ error: "That address is not an alias of this mailbox", code: ADDRESS_CODES.notAlias },
		404,
	],
} as const;

/** The mailbox the path names by its id, or `null`: an address names none. */
async function mailboxOfPath(db: D1Database, named: string | undefined) {
	return isMailboxId(named) ? mailboxById(db, named) : null;
}

addresses.get(R, async (c) => {
	const mailbox = await mailboxOfPath(c.env.DB, c.req.param("mailbox"));
	if (mailbox === null) return c.json(NOT_FOUND, 404);
	// What the instance has seen of an address is told to a member of the mailbox only.
	const observed = await isMemberOf(c.env.DB, mailbox.id, c.var.user.id);
	const answer: AddressesAnswer = {
		mailbox: mailbox.address,
		addresses: await addressViews(c.env.DB, mailbox.id, configuredDomains(c.env.DOMAINS), observed),
		limit: ALIAS_LIMITS.perMailbox,
		observed,
	};
	return c.json(answer);
});

addresses.post(R, async (c) => {
	const mailbox = await mailboxOfPath(c.env.DB, c.req.param("mailbox"));
	if (mailbox === null) return c.json(NOT_FOUND, 404);
	const parsed = AddressBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	const checked = aliasRefusal(parsed.data.address, {
		domains: configuredDomains(c.env.DOMAINS),
		allowed: (c.env.EMAIL_ADDRESSES ?? []) as readonly string[],
	});
	if ("refused" in checked) {
		const [body, status] = REFUSED[checked.refused];
		return c.json(body, status);
	}
	const given = await giveAlias(c.env.DB, mailbox, checked.alias, c.var.user.id);
	if (!given.given) {
		const [body, status] = REFUSED[given.why];
		return c.json(body, status);
	}
	const answer: AliasGiven = { address: checked.alias, wasAnothers: given.wasAnothers };
	return c.json(answer, 201);
});

addresses.delete(R, async (c) => {
	const mailbox = await mailboxOfPath(c.env.DB, c.req.param("mailbox"));
	if (mailbox === null) return c.json(NOT_FOUND, 404);
	const parsed = AddressBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	const alias = parsed.data.address.trim().toLowerCase();
	const taken = await takeAlias(c.env.DB, mailbox, alias, c.var.user.id);
	if (taken !== "taken") {
		const [body, status] = REFUSED[taken];
		return c.json(body, status);
	}
	return c.body(null, 204);
});
