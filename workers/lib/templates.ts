// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A person's templates in D1 (ADR-0025): every statement names the person by their own id, from
 * the session, and a template only by its id beside it, so one id is nothing to anyone else.
 * The Worker stores them and decides nothing by them.
 */
import {
	nameKey,
	TEMPLATE_LIMITS,
	type Template,
	type TemplateEntry,
} from "../../apps/podbay/shared/templates";
import type { NewTemplate, TemplateChange } from "../../apps/podbay/shared/templates-schema";

/** Why a write was refused: too many templates, or a name the person uses already. */
export type Refused = "too-many" | "name-taken";

const COLUMNS = `"id", "name", "html", "created_at", "updated_at"`;

const one = (db: D1Database, userId: string, id: string) =>
	db
		.prepare(`select ${COLUMNS} from "user_templates" where "id" = ?1 and "user_id" = ?2`)
		.bind(id, userId);

/** The person's templates, by name, without their bodies. */
export async function templatesOf(db: D1Database, userId: string): Promise<TemplateEntry[]> {
	const { results } = await db
		.prepare(
			`select "id", "name", "updated_at" from "user_templates" where "user_id" = ?1
			 order by "name_key", "name", "id"`,
		)
		.bind(userId)
		.all<TemplateEntry>();
	return results;
}

/** One template of the person's, or `null`: one that is someone else's is not there. */
export function templateOf(db: D1Database, userId: string, id: string): Promise<Template | null> {
	return one(db, userId, id).first<Template>();
}

/**
 * Whether a write was refused by the unique index on the person and the name's key (`nameKey`):
 * the person has another template with this name, without regard to case in every alphabet.
 * The index decides, so two requests at once cannot both keep one name.
 */
const isUnique = (error: unknown) => error instanceof Error && /UNIQUE/i.test(error.message);

/** A new template's id: 32 hex characters from the platform's random source. */
function newTemplateId(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Adds a template. The count is checked by the statement that writes, so the 51st is refused
 * however many requests come at once.
 */
export async function addTemplate(
	db: D1Database,
	userId: string,
	template: NewTemplate,
	now: string,
): Promise<Template | Refused> {
	const id = newTemplateId();
	try {
		const written = await db
			.prepare(
				`insert into "user_templates"
				   ("id", "user_id", "name", "name_key", "html", "created_at", "updated_at")
				 select ?1, ?2, ?3, ?4, ?5, ?6, ?6
				 where (select count(*) from "user_templates" where "user_id" = ?2) < ?7`,
			)
			.bind(
				id,
				userId,
				template.name,
				nameKey(template.name),
				template.html,
				now,
				TEMPLATE_LIMITS.count,
			)
			.run();
		if ((written.meta.changes ?? 0) === 0) return "too-many";
	} catch (error) {
		if (isUnique(error)) return "name-taken";
		throw error;
	}
	return { id, name: template.name, html: template.html, created_at: now, updated_at: now };
}

/**
 * Renames a template or replaces its body; `null` when the person has no template `id`. Someone
 * else's id matches no row, so it is not there whatever the name: the index is asked only about
 * the person's own template.
 */
export async function changeTemplate(
	db: D1Database,
	userId: string,
	id: string,
	change: TemplateChange,
	now: string,
): Promise<Template | null | Refused> {
	try {
		const [written, stored] = await db.batch<Template>([
			db
				.prepare(
					`update "user_templates" set "name" = coalesce(?3, "name"),
					 "name_key" = coalesce(?4, "name_key"), "html" = coalesce(?5, "html"),
					 "updated_at" = ?6 where "id" = ?1 and "user_id" = ?2`,
				)
				.bind(
					id,
					userId,
					change.name ?? null,
					change.name === undefined ? null : nameKey(change.name),
					change.html ?? null,
					now,
				),
			one(db, userId, id),
		]);
		if ((written?.meta.changes ?? 0) === 0) return null;
		return stored?.results[0] ?? null;
	} catch (error) {
		if (isUnique(error)) return "name-taken";
		throw error;
	}
}

/** Deletes a template; `false` when the person has no template `id`. */
export async function deleteTemplate(db: D1Database, userId: string, id: string): Promise<boolean> {
	const deleted = await db
		.prepare(`delete from "user_templates" where "id" = ?1 and "user_id" = ?2`)
		.bind(id, userId)
		.run();
	return (deleted.meta.changes ?? 0) > 0;
}
