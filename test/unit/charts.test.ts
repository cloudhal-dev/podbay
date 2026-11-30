// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: where the chart library may be (ADR-0019, decisions 6 and 7).
 *
 * - `pnpm static charts`: echarts and Kumo's chart entry are imported by the chart module alone,
 *   which takes only the timeseries chart and its palette; no file takes a chart from Kumo's own
 *   entry, none takes either entry whole or reaches into its chart files; `dangerousHtmlFormatter`
 *   is written nowhere; the chart module is loaded lazily by one module, which only the screens
 *   of decision 4 use;
 * - `node scripts/budgets.ts`, after the build: the chunks that hold the library are not in the
 *   first load and hold no `eval(` and at most one call of `Function`, with or without `new`.
 */
import { describe, expect, it } from "vitest";
import { chartChunkProblems } from "../../scripts/budgets.ts";
import {
	CHART_MODULE,
	CHART_SCREENS,
	chartProblems,
	LAZY_MODULE,
} from "../../scripts/checks/charts.ts";

describe("pnpm static charts", () => {
	it("lets the chart module import echarts and the timeseries chart from Kumo's chart entry", () => {
		const source = [
			'import { ChartPalette, TimeseriesChart } from "@cloudflare/kumo/components/chart";',
			'import { BarChart } from "echarts/charts";',
			'import * as echarts from "echarts/core";',
		].join("\n");
		expect(chartProblems(CHART_MODULE, source)).toEqual([]);
	});

	it("refuses echarts and Kumo's chart entry anywhere else", () => {
		for (const spec of ["echarts", "echarts/core", "@cloudflare/kumo/components/chart"]) {
			const problems = chartProblems(
				"modules/mail/app/routes/email-list.tsx",
				`import x from "${spec}";`,
			);
			expect(problems, spec).toHaveLength(1);
		}
		expect(
			chartProblems(
				"modules/mail/app/routes/email-list.tsx",
				'const e = await import("echarts/core");',
			),
		).toHaveLength(1);
	});

	it("refuses another chart of Kumo's, from either entry", () => {
		expect(
			chartProblems(
				CHART_MODULE,
				'import { SankeyChart } from "@cloudflare/kumo/components/chart";',
			),
		).toHaveLength(1);
		for (const name of [
			"Chart",
			"SankeyChart",
			"ChoroplethMap",
			"BubbleMap",
			"GlobeMap",
			"TimeseriesChart",
		]) {
			const source = `import { Button, ${name} } from "@cloudflare/kumo";`;
			expect(chartProblems("apps/podbay/app/admin/OverviewPage.tsx", source), name).toHaveLength(1);
		}
		expect(
			chartProblems(
				"apps/podbay/app/admin/OverviewPage.tsx",
				'import { Button } from "@cloudflare/kumo";',
			),
		).toEqual([]);
	});

	it("refuses the word dangerousHtmlFormatter in code, the chart module's too", () => {
		const source = "const options = { tooltip: { dangerousHtmlFormatter: () => '' } };";
		expect(chartProblems(CHART_MODULE, source)).toHaveLength(1);
		expect(chartProblems("apps/podbay/app/lib/anything.ts", source)).toHaveLength(1);
		// A comment about the rule is not code that breaks it.
		expect(
			chartProblems("apps/podbay/app/lib/anything.ts", "// never dangerousHtmlFormatter"),
		).toEqual([]);
	});

	it("loads the chart module only lazily, from one module", () => {
		expect(chartProblems(LAZY_MODULE, 'const C = lazy(() => import("./DailyChart"));')).toEqual([]);
		expect(chartProblems(LAZY_MODULE, 'import DailyChart from "./DailyChart";')).toHaveLength(1);
		expect(
			chartProblems(
				"apps/podbay/app/admin/OverviewPage.tsx",
				'const C = lazy(() => import("../../packages/ui/charts/DailyChart"));',
			),
		).toHaveLength(1);
	});

	it("lets only the screens of decision 4 show a chart", () => {
		const source = 'import { LazyDailyChart } from "../../packages/ui/charts/index";';
		for (const screen of CHART_SCREENS) expect(chartProblems(screen, source), screen).toEqual([]);
		expect(chartProblems("modules/mail/app/routes/email-list.tsx", source)).toHaveLength(1);
		expect(chartProblems("modules/mail/app/components/EmailPanel.tsx", source)).toHaveLength(1);
	});

	it("refuses either Kumo entry taken whole, which holds every chart without naming one", () => {
		for (const source of [
			'import * as kumo from "@cloudflare/kumo";',
			'import Kumo, * as kumo from "@cloudflare/kumo";',
			'export * from "@cloudflare/kumo";',
			'const kumo = await import("@cloudflare/kumo");',
		]) {
			expect(chartProblems("apps/podbay/app/admin/OverviewPage.tsx", source), source).toHaveLength(
				1,
			);
		}
		// The chart module is held to its two names too, so it may not take its entry whole.
		expect(
			chartProblems(CHART_MODULE, 'import * as charts from "@cloudflare/kumo/components/chart";'),
		).toHaveLength(1);
		// Outside the chart module the entry is refused twice: imported there, and whole.
		expect(
			chartProblems(
				"apps/podbay/app/lib/x.ts",
				'import * as charts from "@cloudflare/kumo/components/chart";',
			),
		).toHaveLength(2);
		// Taking components by name stays allowed.
		expect(
			chartProblems("apps/podbay/app/lib/x.ts", 'import { Button, Grid } from "@cloudflare/kumo";'),
		).toEqual([]);
	});

	it("refuses a path past Kumo's entries into its charts' files, the chart module's too", () => {
		for (const spec of [
			"@cloudflare/kumo/dist/chunks/chart-dgh98nbzo2sux2bs.js",
			"@cloudflare/kumo/dist/components/chart.js",
			"@cloudflare/kumo/dist/chunks/Chart-x.js",
		]) {
			for (const file of [CHART_MODULE, "apps/podbay/app/lib/x.ts"]) {
				expect(chartProblems(file, `import { o as T } from "${spec}";`), `${file} ${spec}`).toEqual(
					[expect.stringContaining("reaches into Kumo's files")],
				);
			}
		}
		// Kumo's other entries are not about charts.
		expect(
			chartProblems(
				"apps/podbay/app/lib/x.ts",
				'import { Button } from "@cloudflare/kumo/components/button";',
			),
		).toEqual([]);
	});
});

describe("the chart library in the build", () => {
	const library = 'el.setAttribute("_echarts_instance_",id);var r="data-zr-dom-id";';

	it("is in a chunk of its own that the first load does not reach", () => {
		const scripts = { "assets/index-a.js": "app()", "assets/DailyChart-b.js": library };
		expect(chartChunkProblems(scripts, ["assets/index-a.js"])).toEqual([]);
		expect(
			chartChunkProblems(scripts, ["assets/index-a.js", "assets/DailyChart-b.js"]),
		).toHaveLength(1);
	});

	it("is found, or the check says it cannot check", () => {
		expect(chartChunkProblems({ "assets/index-a.js": "app()" }, [])).toHaveLength(1);
	});

	it("holds no eval and at most one call of Function, the one behind JSON.parse", () => {
		const one = `${library}JSON.parse?JSON.parse(s):new Function("return ("+s+");")()`;
		expect(chartChunkProblems({ "assets/c.js": one }, [])).toEqual([]);
		expect(chartChunkProblems({ "assets/c.js": `${one};new Function("x")` }, [])).toHaveLength(1);
		expect(chartChunkProblems({ "assets/c.js": `${library};eval(code)` }, [])).toHaveLength(1);
		// A method of that name on an object is not the global.
		expect(chartChunkProblems({ "assets/c.js": `${library};vm.eval(code)` }, [])).toEqual([]);
	});

	it("counts the Function constructor called without new, and not a name that ends in it", () => {
		const one = `${library}JSON.parse?JSON.parse(s):new Function("return ("+s+");")()`;
		// Called without `new`, it is the same constructor, and counts.
		expect(chartChunkProblems({ "assets/c.js": `${library};Function("x")()` }, [])).toEqual([]);
		expect(chartChunkProblems({ "assets/c.js": `${one};Function("x")()` }, [])).toEqual([
			"charts: the chart library's chunks hold 2 calls of Function, at most 1 (ADR-0019)",
		]);
		// Counted across every chunk that holds the library.
		expect(
			chartChunkProblems({ "assets/c.js": one, "assets/d.js": `${library}(0,Function)` }, []),
		).toEqual([]);
		expect(
			chartChunkProblems({ "assets/c.js": one, "assets/d.js": `${library}Function ("x")` }, []),
		).toHaveLength(1);
		// Not a call: a property, a method, or another name ending in Function.
		const not = `${library}Function.prototype.toString.call(e);x.Function(1);isFunction(e);$Function(2)`;
		expect(chartChunkProblems({ "assets/c.js": `${one};${not}` }, [])).toEqual([]);
	});
});
