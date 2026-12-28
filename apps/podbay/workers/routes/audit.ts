// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { ApiContext } from "@podbay/auth/middleware";
/**
 * The instance's audit log (#11): `POST /api/v1/audit`, for whoever manages the instance
 * (`instance.manage` in the route table). It only reads, and is a `POST` because its filter names a
 * mailbox by its address, which no URL carries (ADR-0049, decision 4). Filters by who did it, which mailbox
 * it was about and its kind, each an exact match; newest first, at most 50 rows a page. What a
 * row answers is a projection that holds no secret and no word of mail (`../lib/audit.ts`).
 */
import { Hono } from "hono";
import { readAudit, readAuditQuery } from "../lib/audit";
import type { Env } from "../types";

export const audit = new Hono<ApiContext<Env>>();

audit.post("/api/v1/audit", async (c) => {
	const query = readAuditQuery(await c.req.json().catch(() => null));
	if (query === "invalid") return c.json({ error: "Invalid request.", code: "INVALID" }, 400);
	return c.json(await readAudit(c.env.DB, query));
});
