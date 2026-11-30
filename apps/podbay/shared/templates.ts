// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A person's templates (ADR-0025): saved texts of their own, put into a message from the writing
 * window's menu. A template is the person's, not a mailbox's; it has a name and a body of HTML,
 * and carries no file, no picture of its own and no subject.
 *
 * The strict half, what a request may carry, is `./templates-schema.ts`, loaded by the Worker
 * only. This half is what both sides read.
 */

/** Chosen in ADR-0025, decision 6. */
export const TEMPLATE_LIMITS = {
	/** Templates one person keeps. */
	count: 50,
	/** Characters in a name. */
	name: 100,
	/** Characters of HTML in a body. */
	html: 20_000,
	/** Bytes in one request. */
	requestBytes: 32 * 1024,
} as const;

/** A template in the list: its name, without its body. */
export interface TemplateEntry {
	readonly id: string;
	readonly name: string;
	readonly updated_at: string;
}

/** One template, with its body. */
export interface Template extends TemplateEntry {
	readonly html: string;
	readonly created_at: string;
}

/** What `GET /api/v1/me/templates` answers: the person's templates, by name. */
export interface TemplatesAnswer {
	readonly templates: readonly TemplateEntry[];
}

/** The characters of a text, counted as a person counts them, not as code units. */
export const charactersOf = (text: string): number => [...text].length;

/**
 * The form two names are compared in: a name is unique for its person without regard to case
 * (decision 6), whatever the letters. The Worker stores it beside the name (`name_key`) and the
 * unique index on it decides; the database's `lower()` folds only the letters of English.
 */
export const nameKey = (name: string): string => name.normalize("NFC").toLowerCase();

const TEMPLATE_ID = /^[0-9a-f]{32}$/;

/** Whether a value has the shape of a template's id. An id is opaque and made by the Worker. */
export function isTemplateId(value: unknown): value is string {
	return typeof value === "string" && TEMPLATE_ID.test(value);
}
