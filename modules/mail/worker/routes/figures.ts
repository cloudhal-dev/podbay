// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A mailbox's own figures (ADR-0019, decision 2): `GET …/figures`, that mailbox's counts and how
 * full it is (ADR-0027, decision 10: the object `GET …/storage` answers, from the object's own
 * reading and the instance's limit). The guard has already checked the right (`mailbox.read`:
 * every member) and picked the mailbox, so someone who is not a member, whatever they manage, is
 * told it does not exist before this runs. What is answered is counts and sizes only
 * (`../../shared/figures`).
 */
import { Hono } from "hono";
import type { MailboxFigures } from "../../shared/figures";
import type { MailboxDO } from "../durableObject/index";
import { storageOf } from "../lib/room";

/**
 * What this route takes from the guard: the mailbox's storage, and nothing of the session. So
 * the file needs nothing of the shell's `workers/auth/` (ADR-0018, step 2.5).
 */
type Guarded = {
	Bindings: { DB: D1Database };
	Variables: { mailboxStub: DurableObjectStub<MailboxDO> };
};

export const figures = new Hono<Guarded>();

figures.get("/api/v1/mailboxes/:mailboxId/figures", async (c) => {
	const [counts, storage] = await Promise.all([
		c.var.mailboxStub.figures(),
		storageOf(c.env.DB, c.var.mailboxStub),
	]);
	return c.json({ ...counts, storage } satisfies MailboxFigures);
});
