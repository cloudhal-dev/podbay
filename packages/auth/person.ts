// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A person's own name: what a name may be, and the one statement that changes it.
 *
 * The name is shown to others on the instance (the list of people, a mailbox's members, the audit
 * log) beside the sign-in address, which is what says who someone is. It is written by three
 * routes, each with `PersonNameSchema`: the first owner's setup, accepting an invitation, and
 * `PUT /api/v1/me/name`. Better Auth's own `/update-user`, which takes any string and a picture's
 * address, is refused over HTTP (`REFUSED_AUTH_PATHS`), so there is no other way.
 */
import { MAX_PERSON_NAME, personName } from "@podbay/contract/person-name";
import { z } from "zod";

/** A string is held to four times its characters first, so that a long one is not looked through. */
export const PersonNameSchema = z
	.string()
	.max(MAX_PERSON_NAME * 4)
	.transform((given, context) => {
		const name = personName(given);
		if (name !== null) return name;
		context.addIssue({ code: "custom", message: "not a name" });
		return z.NEVER;
	});

/** How often a person changes their name in a day: each time is a row the managers read past. */
export const MAX_RENAMES_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60_000;

/**
 * Gives a person another name, with an audit row in the same transaction. The name they have
 * already changes nothing and leaves no row. The row says who and when, and neither name.
 *
 * The rows of the last day are what the limit counts, in the statement that writes the next one,
 * so two requests at once cannot both be the last; and the name follows only where the row was
 * written. `false` when the limit refused it: then nothing was written.
 */
export async function renamePerson(
	db: D1Database,
	input: { readonly userId: string; readonly name: string; readonly now: number },
): Promise<boolean> {
	const at = new Date(input.now).toISOString();
	const row = crypto.randomUUID();
	const [, , kept] = await db.batch<{ name: string }>([
		// First, while the name it is asked against is still the old one.
		db
			.prepare(
				`insert into "audit" ("id", "at", "actor_user_id", "action", "target")
				 select ?3, ?4, ?1, 'person.renamed', ?1
				 where exists (select 1 from "user" where "id" = ?1 and "name" <> ?2)
				 and (select count(*) from "audit"
				      where "at" > ?5 and "actor_user_id" = ?1 and "action" = 'person.renamed') < ?6`,
			)
			.bind(
				input.userId,
				input.name,
				row,
				at,
				new Date(input.now - DAY_MS).toISOString(),
				MAX_RENAMES_PER_DAY,
			),
		db
			.prepare(
				`update "user" set "name" = ?2, "updatedAt" = ?3
				 where "id" = ?1 and exists (select 1 from "audit" where "id" = ?4)`,
			)
			.bind(input.userId, input.name, at, row),
		db.prepare(`select "name" from "user" where "id" = ?1`).bind(input.userId),
	]);
	return kept?.results[0]?.name === input.name;
}
