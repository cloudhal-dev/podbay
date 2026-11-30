// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The place an instance was set up in, and whether its configuration still says the same
 * (ADR-0029, decisions 2, 7 and 9).
 *
 * A Durable Object is made where its namespace's jurisdiction says, and the same name gives
 * another object in another jurisdiction (docs/cloudflare/ledger.json,
 * `runtime.durable_objects.jurisdiction.name_differs`). So a `DATA_PLACE` changed on an
 * instance that holds mail would make every mailbox look empty. The place is therefore recorded
 * in the index once, when the first owner is made, and compared with the configuration at every
 * request that reaches mail and at every arrival: when they differ, Podbay serves no mail, takes
 * none and makes no mailbox, and the health answer says `mismatch`.
 *
 * Podbay checks only what it makes: the mailbox objects and the assistant's. The index, the
 * bucket and the queues are where the deployer made them, which the Worker cannot read.
 */
import { type Place, parsePlace } from "@podbay/contract/place";
import { ownerExists } from "../auth/store";

/** The key of the place in `instance_settings`. */
export const DATA_PLACE_KEY = "data_place";

export type PlaceState =
	/** The recorded place, and the configuration says the same. */
	| { readonly kind: "set"; readonly place: Place }
	/** No first owner yet: nothing is recorded and nothing can disagree. */
	| { readonly kind: "unset" }
	/** The configuration names another place than the recorded one, or none Podbay offers. */
	| { readonly kind: "mismatch" };

/** What a route that reaches mail answers while the place disagrees: one refusal, saying why. */
export const PLACE_MISMATCH = {
	error:
		"The data place in this Worker's configuration is not the one this instance was set up in. Mail is off until they agree.",
	code: "PLACE_MISMATCH",
} as const;

/** The place written in the index, or `null` when none is (or the table is not there yet). */
async function recordedPlace(db: D1Database): Promise<string | null> {
	try {
		const row = await db
			.prepare(`select "value" from "instance_settings" where "key" = ?1`)
			.bind(DATA_PLACE_KEY)
			.first<{ value: string }>();
		return row?.value ?? null;
	} catch (error) {
		// Before the migration that makes the table, nothing is recorded.
		if (error instanceof Error && error.message.includes("no such table")) return null;
		throw error;
	}
}

/**
 * The instance's place and whether the configuration agrees with it.
 *
 * An instance set up before the place was recorded (decision 7) has an owner and no place: it
 * is left where it is. When its configuration says `none`, `none` is what it is, and with
 * `record` it is written, once, so a later change of the setting is a mismatch. With any other
 * configured place it is a mismatch: its objects were made with no jurisdiction. The health
 * answer asks without `record`, so a public route writes nothing.
 */
export async function placeState(
	env: { DB: D1Database; DATA_PLACE?: string },
	options: { readonly record: boolean },
): Promise<PlaceState> {
	const configured = parsePlace(env.DATA_PLACE);
	const recorded = await recordedPlace(env.DB);
	if (recorded !== null) {
		return configured !== null && recorded === configured
			? { kind: "set", place: configured }
			: { kind: "mismatch" };
	}
	if (!(await ownerExists(env.DB))) return { kind: "unset" };
	if (configured !== "none") return { kind: "mismatch" };
	if (options.record) {
		try {
			await env.DB.prepare(
				`insert or ignore into "instance_settings" ("key", "value", "updated_at", "updated_by")
				 values (?1, 'none', ?2, null)`,
			)
				.bind(DATA_PLACE_KEY, new Date().toISOString())
				.run();
		} catch (error) {
			// An index the migration has not reached yet: nothing to record in, and nothing recorded.
			if (error instanceof Error && error.message.includes("no such table")) {
				return { kind: "set", place: "none" };
			}
			throw error;
		}
		// Written by this call or by one at the same moment: either way it is what is recorded now.
		return (await recordedPlace(env.DB)) === "none"
			? { kind: "set", place: "none" }
			: { kind: "mismatch" };
	}
	return { kind: "set", place: "none" };
}

/** What health says of the place: the recorded place, `mismatch`, or `unset` (decision 9). */
export function placeAnswer(state: PlaceState): Place | "mismatch" | "unset" {
	return state.kind === "set" ? state.place : state.kind;
}
