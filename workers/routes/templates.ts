// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { ApiContext } from "@podbay/auth/middleware";
/**
 * The signed-in person's own templates (ADR-0025, decision 7): five routes under
 * `/api/v1/me/templates`.
 *
 * The person is taken from the session and from nowhere else: no person is named in the path,
 * the query or the body. A template id that is not the person's is answered exactly as one that
 * does not exist. No route lets an owner or an administrator reach another person's templates,
 * a program key does not reach these, and neither the assistant nor MCP has a tool for them
 * (decision 12). Nothing here gives or takes access, so there is no fresh proof and no audit row.
 */
import { bodyWithin } from "@podbay/mail/worker";
import { Hono } from "hono";
import {
	isTemplateId,
	TEMPLATE_LIMITS,
	type TemplatesAnswer,
} from "../../apps/podbay/shared/templates";
import { parseNewTemplate, parseTemplateChange } from "../../apps/podbay/shared/templates-schema";
import {
	addTemplate,
	changeTemplate,
	deleteTemplate,
	type Refused,
	templateOf,
	templatesOf,
} from "../lib/templates";
import type { Env } from "../types";

const PATH = "/api/v1/me/templates";

const TOO_LARGE = { error: "The request is too large.", code: "TOO_LARGE" } as const;
const INVALID = { error: "Invalid request.", code: "INVALID" } as const;
const NOT_FOUND = { error: "Not found.", code: "NOT_FOUND" } as const;
const REFUSED = {
	"too-many": { error: "You keep as many templates as you can.", code: "TOO_MANY_TEMPLATES" },
	"name-taken": { error: "You have a template with this name.", code: "TEMPLATE_EXISTS" },
} as const satisfies Record<Refused, { error: string; code: string }>;

/** The body of a request as JSON, held to the size a request may have; a number on refusal. */
async function bodyOf(request: Request): Promise<unknown | 413 | 400> {
	const text = await bodyWithin(request, TEMPLATE_LIMITS.requestBytes);
	if (text === null) return 413;
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return 400;
	}
}

export const templates = new Hono<ApiContext<Env>>();

templates.get(PATH, async (c) => {
	const answer: TemplatesAnswer = { templates: await templatesOf(c.env.DB, c.var.user.id) };
	return c.json(answer);
});

templates.get(`${PATH}/:templateId`, async (c) => {
	const id = c.req.param("templateId");
	const found = isTemplateId(id) ? await templateOf(c.env.DB, c.var.user.id, id) : null;
	return found === null ? c.json(NOT_FOUND, 404) : c.json(found);
});

templates.post(PATH, async (c) => {
	const body = await bodyOf(c.req.raw);
	const template = typeof body === "number" ? body : parseNewTemplate(body);
	if (template === 413) return c.json(TOO_LARGE, 413);
	if (template === null || typeof template === "number") return c.json(INVALID, 400);
	const added = await addTemplate(c.env.DB, c.var.user.id, template, new Date().toISOString());
	return typeof added === "string" ? c.json(REFUSED[added], 409) : c.json(added, 201);
});

templates.put(`${PATH}/:templateId`, async (c) => {
	const id = c.req.param("templateId");
	const body = await bodyOf(c.req.raw);
	const change = typeof body === "number" ? body : parseTemplateChange(body);
	if (change === 413) return c.json(TOO_LARGE, 413);
	if (change === null || typeof change === "number") return c.json(INVALID, 400);
	if (!isTemplateId(id)) return c.json(NOT_FOUND, 404);
	const changed = await changeTemplate(
		c.env.DB,
		c.var.user.id,
		id,
		change,
		new Date().toISOString(),
	);
	if (changed === null) return c.json(NOT_FOUND, 404);
	return typeof changed === "string" ? c.json(REFUSED[changed], 409) : c.json(changed);
});

templates.delete(`${PATH}/:templateId`, async (c) => {
	const id = c.req.param("templateId");
	const deleted = isTemplateId(id) && (await deleteTemplate(c.env.DB, c.var.user.id, id));
	return deleted ? c.body(null, 204) : c.json(NOT_FOUND, 404);
});
