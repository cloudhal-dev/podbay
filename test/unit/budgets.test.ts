// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * D13: budgets. `node scripts/budgets.ts` runs after the build in `pnpm check` and fails when the
 * app's first load, the whole app or the Worker weighs more than its budget.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	BUDGETS,
	budgetProblems,
	entries,
	firstLoad,
	gzipped,
	staticImports,
} from "../../scripts/budgets.ts";

describe("the budgets of the build", () => {
	it("count what index.html loads: its module script and its style, not its icons", () => {
		const html = [
			'<link rel="icon" type="image/svg+xml" href="/favicon.svg" />',
			'<script type="module" crossorigin src="/assets/index-a.js"></script>',
			'<link rel="stylesheet" crossorigin href="/assets/index-b.css">',
			'<link rel="modulepreload" crossorigin href="/assets/vendor-c.js">',
		].join("\n");
		expect(entries(html)).toEqual([
			"assets/index-a.js",
			"assets/index-b.css",
			"assets/vendor-c.js",
		]);
	});

	it("follow a static import through the chunks, each once, and never an import()", () => {
		const chunks: Record<string, string> = {
			"assets/index-a.js":
				'import{n as e}from"./shared-d.js";import"./side-e.js";const p=()=>import(`./panel-f.js`);',
			"assets/shared-d.js": 'import{a}from"./index-a.js";export*from"./deep-g.js";',
			"assets/side-e.js": "var x=1;",
			"assets/deep-g.js": "export const y=2;",
			"assets/panel-f.js": 'import{z}from"./never-h.js";',
		};
		expect(staticImports(chunks["assets/index-a.js"] ?? "")).toEqual(["shared-d.js", "side-e.js"]);
		const html = '<script type="module" src="/assets/index-a.js"></script>';
		expect(firstLoad(html, (path) => chunks[path] ?? "")).toEqual([
			"assets/deep-g.js",
			"assets/index-a.js",
			"assets/shared-d.js",
			"assets/side-e.js",
		]);
	});

	it("measure the bytes compressed as the browser downloads them", () => {
		const text = new TextEncoder().encode("a".repeat(10_000));
		expect(gzipped(text)).toBeLessThan(200);
		expect(gzipped(text)).toBeGreaterThan(0);
	});

	it("refuse what is over its budget, and a build that was not measured", () => {
		const within = { firstLoad: BUDGETS.firstLoad, app: 1, worker: 1 };
		expect(budgetProblems(within)).toEqual([]);
		const over = { ...within, app: BUDGETS.app + 1 };
		expect(budgetProblems(over)).toEqual([
			`app: ${(BUDGETS.app + 1).toLocaleString("en")} bytes gzip-compressed, over its budget of ${BUDGETS.app.toLocaleString("en")} (rule D13)`,
		]);
		expect(budgetProblems({ ...within, worker: 0 })).toEqual([
			"worker: nothing measured; run pnpm build first",
		]);
	});

	it("run in pnpm check right after the build, which is what CI runs", () => {
		const scripts = (
			JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }
		).scripts;
		const steps = scripts.check?.split(" && ") ?? [];
		expect(steps.slice(-2)).toEqual(["pnpm build", "node scripts/budgets.ts"]);
	});
});
