// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { ApiContext } from "@podbay/auth/middleware";
import { auditStatement } from "@podbay/auth/store";
/**
 * The limit of a mailbox's size, the instance's own setting (ADR-0027, decision 4):
 * `GET` and `PUT /api/v1/instance/storage-limit`, for whoever manages the instance
 * (`instance.manage` in the route table; the change also needs fresh proof there).
 *
 * The value is one of the two the platform names (`@podbay/contract/storage-limit`), kept in the
 * index's `instance_settings` under its key with who changed it and when, and the change is in
 * the audit log in the same batch. Reading it says nothing of any mailbox: how full a mailbox is
 * is told only to its members (`GET …/storage`).
 */
import {
	parseStorageLimit,
	STORAGE_LIMIT_KEY,
	type StorageLimitSetting,
} from "@podbay/contract/storage-limit";
import { bodyWithin, storageLimit } from "@podbay/mail/worker";
import { Hono } from "hono";
import { z } from "zod";
import type { Env } from "../types";

const PATH = "/api/v1/instance/storage-limit";

/** The body is one small object: anything larger is refused before it is read. */
const MAX_BODY = 256;

const INVALID = { error: "Invalid request.", code: "INVALID" } as const;
const TOO_LARGE = { error: "The request is too large.", code: "TOO_LARGE" } as const;

/** The body's text as JSON: `{ "limit": <one of the two, as a number> }`, and nothing else. */
const LimitBodySchema = z
	.string()
	.transform((text, context) => {
		try {
			return JSON.parse(text) as unknown;
		} catch {
			context.addIssue({ code: "custom", message: "not JSON" });
			return z.NEVER;
		}
	})
	.pipe(
		z.object({ limit: z.number().refine((value) => parseStorageLimit(value) !== null) }).strict(),
	);

export const storageLimitRoutes = new Hono<ApiContext<Env>>();

storageLimitRoutes.get(PATH, async (c) => {
	const answer: StorageLimitSetting = await storageLimit(c.env.DB);
	return c.json(answer);
});

storageLimitRoutes.put(PATH, async (c) => {
	const text = await bodyWithin(c.req.raw, MAX_BODY);
	const body = LimitBodySchema.safeParse(text);
	if (text === null) return c.json(TOO_LARGE, 413);
	const limit = body.success ? parseStorageLimit(body.data.limit) : null;
	if (limit === null) return c.json(INVALID, 400);
	const now = new Date().toISOString();
	await c.env.DB.batch([
		c.env.DB.prepare(
			`insert into "instance_settings" ("key", "value", "updated_at", "updated_by")
			 values (?1, ?2, ?3, ?4)
			 on conflict ("key") do update set "value" = excluded."value",
				"updated_at" = excluded."updated_at", "updated_by" = excluded."updated_by"`,
		).bind(STORAGE_LIMIT_KEY, String(limit), now, c.var.user.id),
		auditStatement(
			c.env.DB,
			{
				actorUserId: c.var.user.id,
				action: "instance.storage_limit_changed",
				detail: JSON.stringify({ limit }),
			},
			now,
		),
	]);
	const answer: StorageLimitSetting = { limit, assumed: false };
	return c.json(answer);
});
