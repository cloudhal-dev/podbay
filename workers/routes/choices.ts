// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { ApiContext } from "@podbay/auth/middleware";
import { bodyWithin } from "@podbay/mail/worker";
/**
 * The signed-in person's own choices (ADR-0012): `GET` and `PUT /api/v1/me/choices`.
 *
 * The person is taken from the session and from nowhere else: no id in the path, the query or
 * the body, so there is nothing to point at someone else. No route lets an owner or an
 * administrator reach another person's choices, a program key does not reach these, and
 * neither the assistant nor MCP has a tool for them. Nothing here gives or takes access, so
 * there is no fresh proof and no audit row.
 */
import { Hono } from "hono";
import { MAX_CHOICES_BYTES } from "../../apps/podbay/shared/choices";
import { parseChange } from "../../apps/podbay/shared/choices-schema";
import { choicesOf, mergeChoices } from "../lib/choices";
import type { Env } from "../types";

const TOO_LARGE = { error: "The request is too large.", code: "TOO_LARGE" } as const;
const INVALID = { error: "Invalid request.", code: "INVALID" } as const;

/** A body that is not one: too large to read, or not JSON. No JSON value is a symbol. */
const TOO_LARGE_BODY = Symbol("too large");
const NOT_JSON = Symbol("not JSON");

/** The body of a request as JSON, read within MAX_CHOICES_BYTES; a symbol when it is not one. */
async function bodyOf(request: Request): Promise<unknown> {
	const text = await bodyWithin(request, MAX_CHOICES_BYTES);
	if (text === null) return TOO_LARGE_BODY;
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return NOT_JSON;
	}
}

export const choices = new Hono<ApiContext<Env>>();

choices.get("/api/v1/me/choices", async (c) => c.json(await choicesOf(c.env.DB, c.var.user.id)));

/**
 * A change carries only the keys that changed; `null` takes a choice back to its default. A
 * key or a value the schema does not know refuses the whole request, and nothing is written.
 */
choices.put("/api/v1/me/choices", async (c) => {
	const body = await bodyOf(c.req.raw);
	const change = typeof body === "symbol" ? body : parseChange(body);
	if (change === TOO_LARGE_BODY) return c.json(TOO_LARGE, 413);
	if (change === null || typeof change === "symbol") return c.json(INVALID, 400);
	// A change that names nothing writes nothing: a person who never chose has no row.
	if (Object.keys(change).length === 0) return c.json(await choicesOf(c.env.DB, c.var.user.id));

	const merged = await mergeChoices(c.env.DB, c.var.user.id, change, new Date().toISOString());
	if (merged === "newer") {
		return c.json(
			{
				error: "These choices were written by a later version of Podbay and are left as they are.",
				code: "NEWER_VERSION",
			},
			409,
		);
	}
	return c.json(merged);
});
