/**
 * ADR-0041: who must have the authenticator app, who is held, and what a held person or one in
 * the grace reaches. The rule is one pure function; its lists are pinned here, and every Better
 * Auth path they name is an endpoint of the installed version.
 */
import { DatabaseSync } from "node:sqlite";
import { COMMON_REFUSALS } from "@podbay/contract/refusals";
import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { FRESH_AUTH_PATHS } from "../../packages/auth/fresh.ts";
import { authOptions } from "../../packages/auth/options.ts";
import { ROUTE_TABLE } from "../../packages/auth/route-table.ts";
import {
	APP_OFF_PATH,
	authEndpointServed,
	GRACE_DAYS,
	GRACE_REFUSED_AUTH_PATHS,
	HELD_AUTH_PATHS,
	HELD_ROUTES,
	MUST_HAVE_APP,
	routeServed,
	SECOND_STEP_REQUIRED,
	type SecondStepState,
	secondStepAnswer,
	secondStepState,
} from "../../packages/auth/second-step.ts";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const later = new Date(NOW + 1000).toISOString();
const earlier = new Date(NOW - 1000).toISOString();

describe("who must have the app, and who is held", () => {
	it("owners and administrators must; members never", () => {
		expect([...MUST_HAVE_APP].sort()).toEqual(["admin", "owner"]);
		for (const appOn of [true, false]) {
			for (const graceUntil of [null, later, earlier]) {
				expect(secondStepState({ role: "member", appOn, graceUntil }, NOW)).toBe("free");
			}
		}
	});

	it.each(["owner", "admin"] as const)("an %s with the app on has it, grace or none", (role) => {
		for (const graceUntil of [null, later, earlier]) {
			expect(secondStepState({ role, appOn: true, graceUntil }, NOW)).toBe("has");
		}
	});

	it.each(["owner", "admin"] as const)(
		"an %s without the app is in the grace until it ends, and held at that instant and after",
		(role) => {
			expect(secondStepState({ role, appOn: false, graceUntil: later }, NOW)).toBe("grace");
			expect(
				secondStepState({ role, appOn: false, graceUntil: new Date(NOW).toISOString() }, NOW),
			).toBe("held");
			expect(secondStepState({ role, appOn: false, graceUntil: earlier }, NOW)).toBe("held");
			expect(secondStepState({ role, appOn: false, graceUntil: null }, NOW)).toBe("held");
		},
	);

	it("takes a grace it cannot read as none", () => {
		expect(secondStepState({ role: "owner", appOn: false, graceUntil: "soon" }, NOW)).toBe("held");
	});

	it("tells the app whether the rule applies and the end of a running grace, nothing more", () => {
		expect(GRACE_DAYS).toBe(7);
		expect(secondStepAnswer({ role: "owner", appOn: false, graceUntil: later }, NOW)).toEqual({
			required: true,
			graceUntil: later,
		});
		expect(secondStepAnswer({ role: "owner", appOn: false, graceUntil: earlier }, NOW)).toEqual({
			required: true,
			graceUntil: null,
		});
		expect(secondStepAnswer({ role: "admin", appOn: true, graceUntil: later }, NOW)).toEqual({
			required: true,
			graceUntil: null,
		});
		expect(secondStepAnswer({ role: "member", appOn: false, graceUntil: later }, NOW)).toEqual({
			required: false,
			graceUntil: null,
		});
	});

	it("refuses with one answer, whose code every route may answer with", () => {
		expect(SECOND_STEP_REQUIRED).toEqual({
			error: "Set up an authenticator app to continue.",
			code: "SECOND_STEP_REQUIRED",
		});
		expect(Object.values(COMMON_REFUSALS)).toContain(SECOND_STEP_REQUIRED.code);
	});
});

describe("what a held person reaches", () => {
	it("is exactly the four routes of the record, each a route of the table for any signed-in person", () => {
		expect([...HELD_ROUTES].sort()).toEqual(
			[
				"GET /api/v1/me",
				"GET /api/v1/config",
				"GET /api/v1/me/choices",
				"PUT /api/v1/me/choices",
			].sort(),
		);
		for (const route of HELD_ROUTES) {
			const entry = ROUTE_TABLE.find((r) => `${r.method} ${r.path}` === route);
			expect(entry?.right, route).toBe("session");
			expect(entry?.fresh, route).toBeUndefined();
		}
	});

	it("is no other route of the table, and in the grace every route but those marked fresh or sensitive", () => {
		for (const entry of ROUTE_TABLE) {
			const route = `${entry.method} ${entry.path}`;
			expect(routeServed("held", entry.method, entry.path, entry), route).toBe(
				HELD_ROUTES.has(route),
			);
			expect(routeServed("grace", entry.method, entry.path, entry), route).toBe(
				entry.fresh !== true && entry.sensitive !== true,
			);
			for (const state of ["free", "has"] as SecondStepState[]) {
				expect(routeServed(state, entry.method, entry.path, entry), route).toBe(true);
			}
		}
	});

	it("of Better Auth's endpoints, is signing in and out, the sessions and turning the app on", () => {
		expect([...HELD_AUTH_PATHS].sort()).toEqual(
			[
				"/sign-in/email",
				"/passkey/generate-authenticate-options",
				"/passkey/verify-authentication",
				"/two-factor/verify-totp",
				"/two-factor/verify-backup-code",
				"/two-factor/enable",
				"/two-factor/get-totp-uri",
				"/get-session",
				"/sign-out",
				"/list-sessions",
				"/revoke-session",
			].sort(),
		);
		// Turning the app on stays held to fresh proof, as it is for everyone.
		expect(FRESH_AUTH_PATHS.has("/two-factor/enable")).toBe(true);
		for (const path of HELD_AUTH_PATHS) {
			for (const state of ["free", "has", "grace", "held"] as SecondStepState[]) {
				expect(authEndpointServed(state, path), `${state} ${path}`).toBe(true);
			}
		}
	});

	it("in the grace, is everything but what would change how the person signs in", () => {
		expect([...GRACE_REFUSED_AUTH_PATHS].sort()).toEqual(
			[
				"/two-factor/disable",
				"/passkey/generate-register-options",
				"/passkey/verify-registration",
				"/change-password",
				"/change-email",
			].sort(),
		);
		for (const path of GRACE_REFUSED_AUTH_PATHS) {
			expect(authEndpointServed("grace", path), path).toBe(false);
			expect(authEndpointServed("free", path), path).toBe(true);
		}
		expect(authEndpointServed("grace", "/passkey/list-user-passkeys")).toBe(true);
		expect(authEndpointServed("held", "/passkey/list-user-passkeys")).toBe(false);
	});

	it("never includes turning the app off for someone who must have it", () => {
		expect(APP_OFF_PATH).toBe("/two-factor/disable");
		expect(HELD_AUTH_PATHS.has(APP_OFF_PATH)).toBe(false);
		for (const state of ["has", "grace", "held"] as SecondStepState[]) {
			expect(authEndpointServed(state, APP_OFF_PATH), state).toBe(false);
		}
		expect(authEndpointServed("free", APP_OFF_PATH)).toBe(true);
	});
});

describe("the Better Auth paths named in the rule", () => {
	const auth = betterAuth(
		authOptions({
			database: new DatabaseSync(":memory:"),
			baseURL: "https://podbay.test",
			secret: "x".repeat(32),
		}),
	);
	const endpoints = new Set(
		Object.values(auth.api as Record<string, { path?: string }>).map((endpoint) => endpoint.path),
	);

	it.each([...HELD_AUTH_PATHS, ...GRACE_REFUSED_AUTH_PATHS])(
		"%s is an endpoint of the installed version",
		(path) => {
			// An upgrade that renames an endpoint must fail here, not open a way past the rule.
			expect(endpoints.has(path)).toBe(true);
		},
	);
});
