// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A request to mail's API behind the one guard (ADR-0018, decision 1): what the guard sets on
 * it, mail's bindings, and the one thing mail sets on it itself, the mailbox's storage.
 *
 * The guard is a package and imports no module, so the shell hands it `enterMailbox` when it
 * makes it (`apps/podbay/workers/index.ts`). The guard calls it once it has found a member's mailbox in the
 * index, before it decides on the route's right: the storage is reached from the row, by mail's
 * one function (`mailboxStub`, ADR-0029), never from the request (rule S2), and never for a
 * caller without a membership.
 */
import type { ApiContext } from "@podbay/auth/middleware";
import type { MailboxRow } from "@podbay/auth/store";
import { errorFields, log } from "@podbay/platform/log";
import type { Context } from "hono";
import type { MailboxDO } from "./durableObject";
import type { MailEnv } from "./env";
import { ensureOwnAddress } from "./lib/addresses";
import { mailboxStub } from "./lib/mailbox-rpc";

/** What mail sets on a request about a mailbox its caller is a member of. */
export interface MailVariables {
	/** The mailbox's storage (rule S2). */
	mailboxStub: DurableObjectStub<MailboxDO>;
}

/** The context of every route of mail's API. */
export type MailContext = ApiContext<MailEnv, MailVariables>;

/** A member's mailbox was found: reach its storage, and set right what it knows of itself. */
export function enterMailbox<Bindings extends MailEnv>(
	c: Context<ApiContext<Bindings, MailVariables>>,
	row: MailboxRow,
): void {
	const stub = mailboxStub(c.env, row);
	c.set("mailboxStub", stub);
	// The object is told which mailbox it is, after the answer: one that has known since it was
	// made answers from one read and changes nothing. An object made before ADR-0029 learns its
	// id here, so its old files can be moved under it (decision 12), and one whose identity
	// could not be written when it was made gets it now (decision 5). Nothing waits for it.
	c.executionCtx.waitUntil(
		stub
			.identify(row.id, row.address)
			.catch((error: unknown) => log.error("mailbox.identify_failed", errorFields(error))),
	);
	// Its own address is a row of the index's addresses (ADR-0036, decision 2); one whose
	// row is missing gets it again here, and one that has it is left as it is.
	c.executionCtx.waitUntil(
		ensureOwnAddress(c.env.DB, row).catch((error: unknown) =>
			log.error("mailbox.own_address_failed", errorFields(error)),
		),
	);
}
