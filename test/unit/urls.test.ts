// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * No address and no word of mail is in a request's URL (ADR-0049, decision 4): the static check
 * `pnpm static urls` refuses a path that takes one and a Worker that reads one from the query.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROUTE_TABLE } from "../../packages/auth/route-table.ts";
import { at } from "../../packages/client/paths.ts";
import {
	ASKED_FOR,
	appProblems,
	pathProblems,
	pathsIn,
	queryProblems,
} from "../../scripts/checks/urls.ts";

const ROUTER = "modules/mail/worker/router.ts";

describe("a path", () => {
	it("names everything by an id or a link's token, in every route there is", () => {
		expect(pathProblems(ROUTE_TABLE.map((route) => route.path))).toEqual([]);
	});

	it("is read from the table's text, and none with a parameter is missed", () => {
		const parameters = (paths: readonly string[]) =>
			[...new Set(paths.flatMap((path) => path.match(/:\w+/g) ?? []))].sort();
		const written = pathsIn(readFileSync("packages/auth/route-table.ts", "utf8"));
		expect(parameters(written)).toEqual(parameters(ROUTE_TABLE.map((route) => route.path)));
	});

	it.each(["address", "alias", "email", "sender", "q", "subject", "name"])(
		"is refused when it takes :%s",
		(name) => {
			expect(pathProblems([`/api/v1/mailboxes/:mailboxId/things/:${name}`])).toHaveLength(1);
		},
	);
});

describe("the query", () => {
	it("is read for which list and its layout only, in the router there is", () => {
		expect(queryProblems(ROUTER, readFileSync(ROUTER, "utf8"))).toEqual([]);
		expect([...ASKED_FOR]).toEqual(["folder", "limit", "order", "page", "threaded"]);
	});

	it.each([
		`c.req.query("q")`,
		`c.req.query("from")`,
		`c.req.query('subject')`,
		`c.req.query()`,
		`c.req.query(name)`,
		`c.req.queries("folder")`,
		`new URL(c.req.url).searchParams.get("folder")`,
	])("is refused when a route reads %s", (code) => {
		expect(queryProblems("modules/mail/worker/routes/labels.ts", code)).toHaveLength(1);
	});

	it("is refused when a helper is handed another name, or one not written out", () => {
		expect(queryProblems(ROUTER, `intQuery(c, "query")`)).toHaveLength(1);
		expect(queryProblems(ROUTER, `boolQuery(c, name)`)).toHaveLength(1);
		expect(queryProblems(ROUTER, "function intQuery(c, key) {\n\tc.req.query(key);\n}")).toEqual(
			[],
		);
		expect(queryProblems(ROUTER, "function other(c, key) {\n\tc.req.query(key);\n}")).toHaveLength(
			1,
		);
	});

	it("is not looked at in the app, whose own pages keep a search in their address", () => {
		expect(queryProblems("modules/mail/app/lib/search.ts", `url.searchParams.get("q")`)).toEqual(
			[],
		);
	});
});

describe("a path the app asks for", () => {
	it.each(["..", ".", "", "../folders/trash?", "a/b", "a?b=c", "a#b", "%2e%2e", "a@sender.test"])(
		"is the one written in the code when a value is %j",
		(value) => {
			const url = new URL(
				at`/api/v1/mailboxes/${"m"}/emails/${value}/thread/read`,
				"https://a.test",
			);
			const parts = url.pathname.split("/");
			expect([parts.slice(0, 6), parts.slice(7)]).toEqual([
				["", "api", "v1", "mailboxes", "m", "emails"],
				["thread", "read"],
			]);
			expect([url.search, url.hash, url.host]).toEqual(["", "", "a.test"]);
		},
	);

	it("keeps an id as it is", () => {
		expect(at`/api/v1/things/${"mbx_1-a"}`).toBe("/api/v1/things/mbx_1-a");
	});

	it("is refused when a value is put into it by hand", () => {
		const file = "modules/mail/app/services/api.ts";
		const id = "$" + "{id}";
		expect(appProblems(file, `get(\`/api/v1/labels/${id}\`)`)).toHaveLength(1);
		expect(appProblems(file, `open(\`${id}/api/v1/labels/${id}\`)`)).toHaveLength(1);
		expect(appProblems(file, 'get("/api/v1/labels/" + id)')).toHaveLength(1);
		expect(appProblems(file, `get(at\`/api/v1/labels/${id}\`)`)).toEqual([]);
		expect(appProblems(file, 'get("/api/v1/labels")')).toEqual([]);
	});
});
