// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Limits on Podbay's own public routes (issue #10, rule S10): the first-owner call and the
 * operator's recovery call, an invitation and a recovery link, health and the setup status.
 * Better Auth limits its own endpoints (`/api/auth/*`) itself and is not counted here.
 *
 * A route is put in a group by its entry in the route table (`limit`); the guard asks this
 * module before the route does any work. Each group counts requests per client address in a
 * fixed window that starts with the first request: `max` requests are served, then every
 * request is refused with 429 until the window ends, and the next request starts a new one.
 *
 * **The address** is `cf-connecting-ip`, which Cloudflare sets itself (docs/cloudflare/ledger.json,
 * `runtime.headers.cf_connecting_ip`). An IPv6 address counts by its /64, the block one
 * connection is usually given, so an address cannot be renewed for every request; an IPv4
 * address written as IPv6 counts as itself. A request without the header (only off Cloudflare)
 * counts in one bucket of its own.
 *
 * **What is stored** is a row of `public_limits` (migrations/0009_public_limits.sql): a key, the
 * end of the window and a count. The key is an HMAC under the instance secret over a label of
 * this use, the group and the address, so the table holds no address and a key made here means
 * nothing anywhere else. Better Auth's own `rateLimit` table is not used: it keys its rows by
 * the raw address and the path, and deletes every row older than the longest window it is
 * configured with (a minute), which would end a quarter-hour window early.
 *
 * **One statement counts and refuses**: an insert that, on a key already there, starts a new
 * window when the old one ended and counts one more while the count is below the limit, and
 * otherwise changes nothing and returns no row. The statement reads and writes the row in one
 * step, so two requests at once cannot both take the last place, in whatever isolate they run,
 * and no more than `max` are served in a window. A refused request writes nothing.
 *
 * **The answer** of a refused request is the same for every group and every route, whatever
 * the route would have said (a used token, a wrong token, a right one): 429, `LIMITED` and a
 * `Retry-After` in seconds.
 *
 * **When the count cannot be asked** (the table is not there yet because the Worker was
 * deployed before its migration, or the database refuses), the request is served and the
 * failure logged: the limit holds back a flood, it is not what proves a token, and every route
 * it covers checks its own token as before. Nothing a caller sends can cause that failure: the
 * statement binds a key made here and three numbers.
 */
import { errorFields, log } from "@podbay/platform/log";

export type LimitGroup = "setup" | "invitation" | "recovery" | "reset" | "status";

export interface Limit {
	/** Requests served from one address in one window. */
	readonly max: number;
	readonly windowSeconds: number;
}

/**
 * - `setup`: the two calls that take the setup token. Its holder types it once or twice; five a
 *   quarter-hour leave room for a typing mistake and give anyone else five tries, shared by the
 *   two calls, at a token of 24 characters at least.
 * - `invitation`: opening a link and accepting it are two requests for one person, and a team is
 *   often invited at once from behind one office address; twenty a quarter-hour is several
 *   people, and the token is 256 random bits, so the limit is about a flood of password hashing,
 *   which accepting does, not about guessing.
 * - `recovery`: the same two requests, for one person at a time and rarely; ten a quarter-hour.
 * - `reset`: asking for a link to the recovery address, checking it and using it (ADR-0042),
 *   shared by the three; ten a quarter-hour. The mails themselves have caps of their own.
 * - `status`: health and whether the instance waits for its first owner. They do almost no
 *   work; a page asks the status at most once a minute and a monitor every few seconds, so sixty
 *   a minute only holds back a flood.
 */
export const PUBLIC_LIMITS: Readonly<Record<LimitGroup, Limit>> = {
	setup: { max: 5, windowSeconds: 15 * 60 },
	invitation: { max: 20, windowSeconds: 15 * 60 },
	recovery: { max: 10, windowSeconds: 15 * 60 },
	reset: { max: 10, windowSeconds: 15 * 60 },
	status: { max: 60, windowSeconds: 60 },
};

/** The body of every refused request, whatever the group and whatever the route would say. */
export const LIMITED = { error: "Too many requests. Try again later.", code: "LIMITED" } as const;

/** What the HMAC of a key signs first: this use, and no other use of the instance secret. */
export const LIMIT_LABEL = "podbay/public-route-limit/v1";

/** The bucket of a request that carries no address. */
export const NO_ADDRESS = "none";

/** The event of the log line for a count that could not be asked. */
export const LIMIT_FAILED_EVENT = "limits.unavailable";

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const HEX_GROUP = /^[0-9a-f]{1,4}$/;

/** The eight groups of an IPv6 address, four hex digits each, or null when it is not one. */
function ipv6Groups(address: string): string[] | null {
	let text = address;
	// An IPv4 address in the last 32 bits (`::ffff:192.0.2.1`) is two groups.
	const tail = text.slice(text.lastIndexOf(":") + 1);
	if (IPV4.test(tail)) {
		const [a = 0, b = 0, c = 0, d = 0] = tail.split(".").map(Number);
		const hex = (high: number, low: number) => ((high << 8) | low).toString(16);
		text = `${text.slice(0, text.lastIndexOf(":") + 1)}${hex(a, b)}:${hex(c, d)}`;
	}
	const halves = text.split("::");
	if (halves.length > 2) return null;
	const left = halves[0] ? halves[0].split(":") : [];
	const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
	const missing = 8 - left.length - right.length;
	if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
	const groups = [...left, ...Array<string>(missing).fill("0"), ...right];
	if (!groups.every((group) => HEX_GROUP.test(group))) return null;
	return groups.map((group) => group.padStart(4, "0"));
}

/**
 * The bucket a client address counts in: an IPv4 address as it is, an IPv6 address by its /64,
 * an IPv4 address written as IPv6 as the IPv4 address. Anything else counts as itself.
 */
export function clientBucket(header: string | null): string {
	const value = (header ?? "").trim().toLowerCase();
	if (value === "") return NO_ADDRESS;
	if (IPV4.test(value)) return value;
	const groups = value.includes(":") ? ipv6Groups(value) : null;
	if (groups === null) return value;
	if (groups.slice(0, 5).every((g) => g === "0000") && groups[5] === "ffff") {
		const [high = 0, low = 0] = groups.slice(6).map((g) => Number.parseInt(g, 16));
		return [high >> 8, high & 255, low >> 8, low & 255].join(".");
	}
	return `${groups.slice(0, 4).join(":")}::/64`;
}

/** The key of a bucket's row: an HMAC under the instance secret, in hex. */
export async function limitKey(secret: string, group: LimitGroup, bucket: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const signed = new TextEncoder().encode(`${LIMIT_LABEL}\n${group}\n${bucket}`);
	const mac = await crypto.subtle.sign("HMAC", key, signed);
	return [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Counts one request and says whether it is served. ?1 the key, ?2 now, ?3 the window, both in
 * milliseconds, ?4 the limit. On a key already there the update runs only when its window ended
 * (a new one starts) or its count is below the limit; when it does not run, no row is returned.
 * Every column in the `set` reads the row as it was.
 */
const COUNT = `insert into "public_limits" ("key", "ends_at", "count") values (?1, ?2 + ?3, 1)
	on conflict ("key") do update set
		"count" = case when "ends_at" <= ?2 then 1 else "count" + 1 end,
		"ends_at" = case when "ends_at" <= ?2 then ?2 + ?3 else "ends_at" end
	where "ends_at" <= ?2 or "count" < ?4
	returning "count"`;

/** The rows whose window has ended: nothing reads them again. */
const PRUNE = `delete from "public_limits" where "ends_at" <= ?1`;

const ENDS = `select "ends_at" from "public_limits" where "key" = ?1`;

export type Counted = { readonly served: true } | { readonly served: false; retryAfter: number };

/** Counts a request of `group` from the address `header`, under the instance secret. */
export async function count(
	db: D1Database,
	secret: string,
	group: LimitGroup,
	header: string | null,
	now = Date.now(),
): Promise<Counted> {
	const limit = PUBLIC_LIMITS[group];
	const windowMs = limit.windowSeconds * 1000;
	try {
		const key = await limitKey(secret, group, clientBucket(header));
		const row = await db
			.prepare(COUNT)
			.bind(key, now, windowMs, limit.max)
			.first<{ count: number }>();
		if (row !== null) {
			// A new window: the ones that ended before it are of no use to anyone.
			if (row.count === 1) await db.prepare(PRUNE).bind(now).run();
			return { served: true };
		}
		const ends = await db.prepare(ENDS).bind(key).first<{ ends_at: number }>();
		const left = Math.ceil(((ends?.ends_at ?? now + windowMs) - now) / 1000);
		return { served: false, retryAfter: Math.min(Math.max(left, 1), limit.windowSeconds) };
	} catch (error) {
		log.error(LIMIT_FAILED_EVENT, { group, ...errorFields(error) });
		return { served: true };
	}
}
