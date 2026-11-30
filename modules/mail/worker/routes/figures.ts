// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A mailbox's own figures (ADR-0019, decision 2): `GET …/figures`, one call to that mailbox's
 * object and nothing else. The guard has already checked the right (`mailbox.read`: every
 * member) and picked the mailbox, so someone who is not a member, whatever they manage, is told
 * it does not exist before this runs. What is answered is counts only (`../../shared/figures`).
 */
import { Hono } from "hono";
import type { MailboxDO } from "../durableObject/index";

/**
 * What this route takes from the guard: the mailbox's storage, and nothing of the session. So
 * the file needs nothing of the shell's `workers/auth/` (ADR-0018, step 2.5).
 */
type Guarded = { Variables: { mailboxStub: DurableObjectStub<MailboxDO> } };

export const figures = new Hono<Guarded>();

figures.get("/api/v1/mailboxes/:mailboxId/figures", async (c) =>
	c.json(await c.var.mailboxStub.figures()),
);
