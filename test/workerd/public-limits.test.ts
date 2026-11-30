/**
 * Tier 3: Podbay's own public routes are limited per client address (issue #10, rule S10).
 *
 * - the table comes with the accounts database of the release before it, and until it is there
 *   a public route is served and the failure is logged without the address;
 * - each group refuses from one address once its limit is reached, and still serves another
 *   address: the two setup-token calls together, an invitation, a recovery link, health and
 *   the setup status;
 * - a refused request does no work: no owner is made, no invitation accepted, no link used, and
 *   the count does not grow;
 * - its answer is one body for every route and every outcome the route would have had (a
 *   right token, a wrong one, a used one), with a `Retry-After`;
 * - the window ends and a new one counts from the start (the rows are aged, not waited for);
 * - an IPv6 address counts by its /64; the table holds an HMAC and never an address;
 * - without the instance secret a limited route serves nothing.
 */
import { applyD1Migrations, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { app } from "../../apps/podbay/workers/index.ts";
import { createInvitation } from "../../packages/auth/people.ts";
import {
	LIMIT_FAILED_EVENT,
	LIMITED,
	limitKey,
	PUBLIC_LIMITS,
} from "../../packages/auth/public-limits.ts";
import { createRecovery } from "../../packages/auth/recovery.ts";
import { Browser, ORIGIN, PASSWORD, request, seedUser, testEnv } from "./helpers.ts";

const NEW_PASSWORD = "a brand new passphrase";
const ids: Record<string, string> = {};

let lastAddress = 0;
/** A client address of its own for one test; documentation addresses only. */
function address(): string {
	lastAddress += 1;
	return `192.0.2.${lastAddress}`;
}

/** A request from `from`, as Cloudflare hands it to the Worker. */
function from(from: string, path: string, init: RequestInit = {}): Promise<Response> {
	const headers = new Headers(init.headers);
	headers.set("cf-connecting-ip", from);
	return request(path, { ...init, headers });
}
const post = (who: string, path: string, body: unknown) =>
	from(who, path, { method: "POST", body: JSON.stringify(body) });

const ownerBody = (token: string, email = "owner@example.com") => ({
	token,
	name: "Olivia Owner",
	email,
	password: PASSWORD,
});

/** The whole answer of a refused request, to compare byte for byte. */
async function answer(res: Response) {
	return {
		status: res.status,
		type: res.headers.get("content-type"),
		body: await res.text(),
	};
}
const REFUSED = { status: 429, type: "application/json", body: JSON.stringify(LIMITED) };

/** Spend the whole limit of a group from one address with a request that is not refused. */
async function exhaust(who: string, max: number, send: () => Promise<Response>): Promise<void> {
	for (let i = 0; i < max; i++) {
		const res = await send();
		expect(res.status, `request ${i + 1} of ${max} from ${who}`).not.toBe(429);
	}
}

async function rows(): Promise<{ key: string; ends_at: number; count: number }[]> {
	return (
		await testEnv.DB.prepare(`select "key", "ends_at", "count" from "public_limits"`).all<{
			key: string;
			ends_at: number;
			count: number;
		}>()
	).results;
}

/** Make every window look as if it ended `ms` ago (or ends in `-ms`). */
async function age(ms = 1): Promise<void> {
	await testEnv.DB.prepare(`update "public_limits" set "ends_at" = ?1`)
		.bind(Date.now() - ms)
		.run();
}

const count = async (sql: string, ...values: unknown[]) =>
	(
		await testEnv.DB.prepare(sql)
			.bind(...values)
			.first<{ n: number }>()
	)?.n ?? 0;

/** Every line written to the console while `run` runs. */
async function linesDuring(run: () => Promise<void>): Promise<string[]> {
	const lines: string[] = [];
	const keep = (line: unknown) => {
		lines.push(String(line));
	};
	const spies = [
		vi.spyOn(console, "log").mockImplementation(keep),
		vi.spyOn(console, "warn").mockImplementation(keep),
		vi.spyOn(console, "error").mockImplementation(keep),
	];
	try {
		await run();
	} finally {
		for (const spy of spies) spy.mockRestore();
	}
	return lines;
}

beforeAll(async () => {
	// The accounts database as the release before this one left it: everything but the table.
	const before = testEnv.TEST_MIGRATIONS.filter((migration) => migration.name < "0009");
	expect(before).toHaveLength(8);
	await applyD1Migrations(testEnv.DB, before);
});

describe("the migration", () => {
	it("adds the table to the accounts database of the release before it; until then a public route is served and the failure is logged without the address", async () => {
		const table = async () =>
			count(
				`select count(*) as "n" from "sqlite_master" where "type" = 'table' and "name" = ?1`,
				"public_limits",
			);
		expect(await table()).toBe(0);
		const who = "198.51.100.77";
		let status = 0;
		const lines = await linesDuring(async () => {
			status = (await from(who, "/api/setup/status")).status;
		});
		expect(status).toBe(200);
		const failures = lines.filter((line) => line.includes(LIMIT_FAILED_EVENT));
		expect(failures).toHaveLength(1);
		expect(failures[0]).toContain('"group":"status"');
		expect(lines.join("\n")).not.toContain(who);

		await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
		expect(await table()).toBe(1);
		// Nothing was lost on the way, and the instance still waits for its first owner.
		expect(await (await from(who, "/api/setup/status")).json()).toEqual({ needsSetup: true });
		expect(await count(`select count(*) as "n" from "user"`)).toBe(0);
	});
});

describe("the first-owner call and the operator's call", () => {
	it("refuse the sixth call from one address, even with the right token, and make no owner", async () => {
		const who = address();
		const { max } = PUBLIC_LIMITS.setup;
		await exhaust(who, max, () => post(who, "/api/setup/owner", ownerBody("not the token")));
		const right = await post(who, "/api/setup/owner", ownerBody(testEnv.SETUP_TOKEN));
		expect(await answer(right)).toEqual(REFUSED);
		expect(await count(`select count(*) as "n" from "user"`)).toBe(0);
		expect(await (await from(address(), "/api/setup/status")).json()).toEqual({
			needsSetup: true,
		});
		// The count stopped at the limit: a refused request wrote nothing.
		expect((await rows()).map((row) => row.count)).toContain(max);
		expect(Math.max(...(await rows()).map((row) => row.count))).toBe(max);
	});

	it("still compare the token once the limit lets a request through: a wrong one is refused and the right one serves", async () => {
		const who = address();
		const wrong = await post(who, "/api/setup/owner", ownerBody(`${testEnv.SETUP_TOKEN}x`));
		expect(wrong.status).toBe(403);
		const right = await post(who, "/api/setup/owner", ownerBody(testEnv.SETUP_TOKEN));
		expect(right.status).toBe(201);
		const owner = new Browser();
		expect((await owner.signIn("owner@example.com")).status).toBe(200);
		ids.owner = (await owner.me()).id ?? "";
	});

	it("share one limit, so the operator's call is refused after first-owner calls, and issues no link", async () => {
		const who = address();
		const { max } = PUBLIC_LIMITS.setup;
		await exhaust(who, max - 2, () => post(who, "/api/setup/owner", ownerBody("not the token")));
		await exhaust(who, 2, () =>
			post(who, "/api/setup/recovery", { token: "not the token", email: "owner@example.com" }),
		);
		const issued = await count(`select count(*) as "n" from "recoveries"`);
		const refused = await post(who, "/api/setup/recovery", {
			token: testEnv.SETUP_TOKEN,
			email: "owner@example.com",
		});
		expect(await answer(refused)).toEqual(REFUSED);
		expect(await count(`select count(*) as "n" from "recoveries"`)).toBe(issued);

		const elsewhere = await post(address(), "/api/setup/recovery", {
			token: testEnv.SETUP_TOKEN,
			email: "owner@example.com",
		});
		expect(elsewhere.status).toBe(201);
	});
});

describe("an invitation", () => {
	it("is refused from one address after its limit, accepts nothing then, and is still served to another address", async () => {
		const { token } = await createInvitation(testEnv.DB, {
			email: "invited@example.com",
			role: "member",
			createdBy: ids.owner ?? "",
		});
		const who = address();
		const { max } = PUBLIC_LIMITS.invitation;
		await exhaust(who, max, () => from(who, `/api/invitations/${token}`));
		const accept = await post(who, `/api/invitations/${token}/accept`, {
			name: "Ivy",
			password: PASSWORD,
		});
		expect(await answer(accept)).toEqual(REFUSED);
		expect(await answer(await from(who, `/api/invitations/${token}`))).toEqual(REFUSED);
		expect(
			await count(`select count(*) as "n" from "user" where "email" = ?1`, "invited@example.com"),
		).toBe(0);

		const elsewhere = address();
		expect((await from(elsewhere, `/api/invitations/${token}`)).status).toBe(200);
		const accepted = await post(elsewhere, `/api/invitations/${token}/accept`, {
			name: "Ivy",
			password: PASSWORD,
		});
		expect(accepted.status).toBe(201);
	});

	it("counts apart from the other groups: an address held back on invitations still reads health and recovery links", async () => {
		const who = address();
		await exhaust(who, PUBLIC_LIMITS.invitation.max, () => from(who, "/api/invitations/unknown"));
		expect((await from(who, "/api/invitations/unknown")).status).toBe(429);
		expect((await from(who, "/api/health")).status).toBe(200);
		expect((await from(who, "/api/recovery/unknown")).status).toBe(404);
	});
});

describe("a recovery link", () => {
	it("is refused from one address after its limit and is not used up; another address redeems it", async () => {
		ids.lost = await seedUser("lost@example.com", "member");
		const { token } = await createRecovery(testEnv.DB, {
			userId: ids.lost,
			issuedBy: ids.owner ?? null,
		});
		const who = address();
		await exhaust(who, PUBLIC_LIMITS.recovery.max, () => from(who, "/api/recovery/unknown"));
		const redeem = await post(who, `/api/recovery/${token}`, { password: NEW_PASSWORD });
		expect(await answer(redeem)).toEqual(REFUSED);
		expect(
			await count(
				`select count(*) as "n" from "recoveries" where "user_id" = ?1 and "used_at" is not null`,
				ids.lost,
			),
		).toBe(0);
		expect((await new Browser().signIn("lost@example.com", PASSWORD)).status).toBe(200);

		const redeemed = await post(address(), `/api/recovery/${token}`, { password: NEW_PASSWORD });
		expect(redeemed.status).toBe(200);
		expect((await new Browser().signIn("lost@example.com", NEW_PASSWORD)).status).toBe(200);
	});
});

describe("health and the setup status", () => {
	it("share a limit of their own, refused from one address after it and served to another", async () => {
		const who = address();
		const { max } = PUBLIC_LIMITS.status;
		await exhaust(who, max - 1, () => from(who, "/api/health"));
		expect((await from(who, "/api/setup/status")).status).toBe(200);
		expect(await answer(await from(who, "/api/health"))).toEqual(REFUSED);
		expect(await answer(await from(who, "/api/setup/status"))).toEqual(REFUSED);
		expect((await from(address(), "/api/health")).status).toBe(200);
	});
});

describe("the answer of a limited request", () => {
	it("is one body for every route, whatever the route would have answered, with a Retry-After", async () => {
		const { token: invitation } = await createInvitation(testEnv.DB, {
			email: "second@example.com",
			role: "member",
			createdBy: ids.owner ?? "",
		});
		const { token: used } = await createInvitation(testEnv.DB, {
			email: "third@example.com",
			role: "member",
			createdBy: ids.owner ?? "",
		});
		expect(
			(await post(address(), `/api/invitations/${used}/accept`, { name: "T", password: PASSWORD }))
				.status,
		).toBe(201);
		const { token: link } = await createRecovery(testEnv.DB, {
			userId: ids.lost ?? "",
			issuedBy: ids.owner ?? null,
		});

		// Each address spends each group with a request the route answers in its own way.
		const who = address();
		await exhaust(who, PUBLIC_LIMITS.setup.max, () => post(who, "/api/setup/owner", {}));
		await exhaust(who, PUBLIC_LIMITS.invitation.max, () =>
			from(who, `/api/invitations/${invitation}`),
		);
		await exhaust(who, PUBLIC_LIMITS.recovery.max, () => from(who, `/api/recovery/${link}`));
		await exhaust(who, PUBLIC_LIMITS.status.max, () => from(who, "/api/health"));

		const outcomes: [string, () => Promise<Response>][] = [
			[
				"the first owner, right token",
				() => post(who, "/api/setup/owner", ownerBody(testEnv.SETUP_TOKEN, "x@example.com")),
			],
			["the first owner, wrong token", () => post(who, "/api/setup/owner", ownerBody("wrong"))],
			["the first owner, no body", () => post(who, "/api/setup/owner", null)],
			[
				"the operator, right token",
				() =>
					post(who, "/api/setup/recovery", {
						token: testEnv.SETUP_TOKEN,
						email: "owner@example.com",
					}),
			],
			["an invitation that waits", () => from(who, `/api/invitations/${invitation}`)],
			["an invitation used", () => from(who, `/api/invitations/${used}`)],
			["an invitation unknown", () => from(who, "/api/invitations/unknown")],
			[
				"accepting a used invitation",
				() => post(who, `/api/invitations/${used}/accept`, { name: "T", password: PASSWORD }),
			],
			["a recovery link that waits", () => from(who, `/api/recovery/${link}`)],
			["a recovery link unknown", () => from(who, "/api/recovery/unknown")],
			["redeeming a link", () => post(who, `/api/recovery/${link}`, { password: NEW_PASSWORD })],
			[
				"redeeming with a short password",
				() => post(who, `/api/recovery/${link}`, { password: "x" }),
			],
			["health", () => from(who, "/api/health")],
			["the setup status", () => from(who, "/api/setup/status")],
		];
		for (const [name, send] of outcomes) {
			const res = await send();
			const seconds = Number(res.headers.get("retry-after"));
			expect(seconds, name).toBeGreaterThanOrEqual(1);
			expect(seconds, name).toBeLessThanOrEqual(15 * 60);
			expect(await answer(res), name).toEqual(REFUSED);
		}
		// None of them did its work.
		expect(await count(`select count(*) as "n" from "user" where "email" = 'x@example.com'`)).toBe(
			0,
		);
		expect(
			await count(
				`select count(*) as "n" from "recoveries" where "used_at" is not null and "user_id" = ?1`,
				ids.lost,
			),
		).toBe(1);
	});

	it("says how long is left of the window", async () => {
		const who = address();
		await exhaust(who, PUBLIC_LIMITS.recovery.max, () => from(who, "/api/recovery/unknown"));
		await age(-30_000);
		const res = await from(who, "/api/recovery/unknown");
		expect(res.status).toBe(429);
		const seconds = Number(res.headers.get("retry-after"));
		expect(seconds).toBeGreaterThanOrEqual(29);
		expect(seconds).toBeLessThanOrEqual(30);
	});
});

describe("the window", () => {
	it("serves no more than the limit to requests that come at once", async () => {
		const who = address();
		const { max } = PUBLIC_LIMITS.recovery;
		const statuses = await Promise.all(
			Array.from({ length: max + 5 }, () => from(who, "/api/recovery/unknown")),
		).then((answers) => answers.map((res) => res.status));
		expect(statuses.filter((status) => status === 404)).toHaveLength(max);
		expect(statuses.filter((status) => status === 429)).toHaveLength(5);
	});

	it("ends, and the next request starts a new one that counts from the start", async () => {
		const who = address();
		const { max } = PUBLIC_LIMITS.recovery;
		await exhaust(who, max, () => from(who, "/api/recovery/unknown"));
		expect((await from(who, "/api/recovery/unknown")).status).toBe(429);
		await age();
		await exhaust(who, max, () => from(who, "/api/recovery/unknown"));
		expect((await from(who, "/api/recovery/unknown")).status).toBe(429);
	});

	it("leaves no row behind once a new window starts after it ended", async () => {
		for (const group of ["/api/health", "/api/recovery/unknown"]) {
			expect((await from(address(), group)).status).not.toBe(429);
		}
		await age();
		expect((await rows()).length).toBeGreaterThanOrEqual(2);
		const who = address();
		expect((await from(who, "/api/health")).status).toBe(200);
		expect((await rows()).map((row) => row.key)).toEqual([
			await limitKey(testEnv.AUTH_SECRET, "status", who),
		]);
	});
});

describe("what is counted and stored", () => {
	it("counts an IPv6 address by its /64", async () => {
		const max = PUBLIC_LIMITS.recovery.max;
		await exhaust("2001:db8:77::1", max, () => from("2001:db8:77::1", "/api/recovery/unknown"));
		expect((await from("2001:db8:77:0:ffff::2", "/api/recovery/unknown")).status).toBe(429);
		expect((await from("2001:db8:77:1::1", "/api/recovery/unknown")).status).toBe(404);
	});

	it("keeps an HMAC under the instance secret and never the address", async () => {
		const who = "198.51.100.200";
		expect((await from(who, "/api/health")).status).toBe(200);
		const keys = (await rows()).map((row) => row.key);
		expect(keys).toContain(await limitKey(testEnv.AUTH_SECRET, "status", who));
		for (const key of keys) expect(key).toMatch(/^[0-9a-f]{64}$/);
		const dump = JSON.stringify(await rows());
		expect(dump).not.toContain(who);
		expect(dump).not.toContain("198.51.100");
		expect(dump).not.toContain("2001:db8");
	});

	it("serves nothing on a limited route without the instance secret", async () => {
		const env = { ...testEnv, AUTH_SECRET: "" };
		for (const path of ["/api/health", "/api/recovery/unknown"]) {
			const ctx = createExecutionContext();
			const res = await app.fetch(
				new Request(`${ORIGIN}${path}`, { headers: { "cf-connecting-ip": address() } }),
				env,
				ctx,
			);
			await waitOnExecutionContext(ctx);
			expect(res.status, path).toBe(503);
		}
	});
});
