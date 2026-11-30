// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Where an instance's data rests (ADR-0029, decision 1): one place for the whole instance,
 * chosen once by the deployer as the variable `DATA_PLACE`, recorded in the index when the first
 * owner is made, and compared with the configuration wherever mail is reached. `none` is no
 * jurisdiction; the other three are the jurisdictions every platform page read lists
 * (docs/cloudflare/ledger.json, `runtime.durable_objects.jurisdiction`). `fedramp-high`, which
 * only the installed types name, is not offered.
 */

export const PLACES = ["none", "eu", "us", "fedramp"] as const;
export type Place = (typeof PLACES)[number];

/** The place before a deployer names one: what the configuration in the repository says. */
export const DEFAULT_PLACE: Place = "none";

/**
 * The place a configured value names, or `null` for a value that names none. A missing value
 * is the default; anything else must be one of the four exactly, so a value in capitals, with
 * spaces or naming a jurisdiction Podbay does not offer is refused, never guessed at.
 */
export function parsePlace(value: unknown): Place | null {
	if (value === undefined || value === null) return DEFAULT_PLACE;
	return typeof value === "string" && (PLACES as readonly string[]).includes(value)
		? (value as Place)
		: null;
}

/** The jurisdiction a place gives a Durable Object namespace or an agent's route, if any. */
export function jurisdictionOf(place: Place): Exclude<Place, "none"> | undefined {
	return place === "none" ? undefined : place;
}
