// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { charactersOf, TEMPLATE_LIMITS } from "@podbay/mail/shared";
/**
 * The strict half of a person's templates (ADR-0025, decisions 6 and 7): what
 * `POST /api/v1/me/templates` and `PUT /api/v1/me/templates/:templateId` take. A key it does not
 * know, a name that is empty or too long, or a body that is too long refuses the whole request.
 * The Worker checks the type and the sizes; it does not parse the HTML (decision 8): the app
 * cleans a template when it puts it into a message (decision 9).
 *
 * Only the Worker loads this module: the app takes its types from `./templates.ts`, so the
 * schema library stays out of its bundle.
 */
import { z } from "zod";

/** A string is held to four times its characters first, so that a long one is not counted. */
const name = z
	.string()
	.max(TEMPLATE_LIMITS.name * 4)
	.transform((text) => text.trim())
	.refine((text) => text !== "" && charactersOf(text) <= TEMPLATE_LIMITS.name);
const html = z
	.string()
	.max(TEMPLATE_LIMITS.html * 4)
	.refine((text) => charactersOf(text) <= TEMPLATE_LIMITS.html);

const NewTemplateSchema = z.strictObject({ name, html });
const TemplateChangeSchema = z.strictObject({ name: name.optional(), html: html.optional() });

export interface NewTemplate {
	readonly name: string;
	readonly html: string;
}

export interface TemplateChange {
	readonly name?: string;
	readonly html?: string;
}

/** The template a request makes, or `null` when the request is refused. */
export function parseNewTemplate(body: unknown): NewTemplate | null {
	const parsed = NewTemplateSchema.safeParse(body);
	return parsed.success ? parsed.data : null;
}

/** The change a request makes to a template, or `null` when it is refused or names nothing. */
export function parseTemplateChange(body: unknown): TemplateChange | null {
	const parsed = TemplateChangeSchema.safeParse(body);
	if (!parsed.success) return null;
	const change: TemplateChange = {
		...(parsed.data.name === undefined ? {} : { name: parsed.data.name }),
		...(parsed.data.html === undefined ? {} : { html: parsed.data.html }),
	};
	return Object.keys(change).length === 0 ? null : change;
}
