// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: where the chart library may be (ADR-0019, decisions 6 and 7).
 *
 * - `pnpm static charts`: echarts and Kumo's chart entry are imported by the chart module alone,
 *   which takes only the timeseries chart and its palette; no file takes a chart from Kumo's own
 *   entry; `dangerousHtmlFormatter` is written nowhere; the chart module is loaded lazily by one
 *   module, which only the screens of decision 4 use;
 * - `node scripts/budgets.ts`, after the build: the chunks that hold the library are not in the
 *   first load and hold no `eval(` and at most one `new Function`.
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
			const problems = chartProblems("app/routes/email-list.tsx", `import x from "${spec}";`);
			expect(problems, spec).toHaveLength(1);
		}
		expect(
			chartProblems("app/routes/email-list.tsx", 'const e = await import("echarts/core");'),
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
			expect(chartProblems("app/admin/OverviewPage.tsx", source), name).toHaveLength(1);
		}
		expect(
			chartProblems("app/admin/OverviewPage.tsx", 'import { Button } from "@cloudflare/kumo";'),
		).toEqual([]);
	});

	it("refuses the word dangerousHtmlFormatter in code, the chart module's too", () => {
		const source = "const options = { tooltip: { dangerousHtmlFormatter: () => '' } };";
		expect(chartProblems(CHART_MODULE, source)).toHaveLength(1);
		expect(chartProblems("app/lib/anything.ts", source)).toHaveLength(1);
		// A comment about the rule is not code that breaks it.
		expect(chartProblems("app/lib/anything.ts", "// never dangerousHtmlFormatter")).toEqual([]);
	});

	it("loads the chart module only lazily, from one module", () => {
		expect(chartProblems(LAZY_MODULE, 'const C = lazy(() => import("./DailyChart"));')).toEqual([]);
		expect(chartProblems(LAZY_MODULE, 'import DailyChart from "./DailyChart";')).toHaveLength(1);
		expect(
			chartProblems(
				"app/admin/OverviewPage.tsx",
				'const C = lazy(() => import("~/components/charts/DailyChart"));',
			),
		).toHaveLength(1);
	});

	it("lets only the screens of decision 4 show a chart", () => {
		const source = 'import { LazyDailyChart } from "~/components/charts";';
		for (const screen of CHART_SCREENS) expect(chartProblems(screen, source), screen).toEqual([]);
		expect(chartProblems("app/routes/email-list.tsx", source)).toHaveLength(1);
		expect(chartProblems("app/components/EmailPanel.tsx", source)).toHaveLength(1);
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

	it("holds no eval and at most one new Function", () => {
		const one = `${library}JSON.parse?JSON.parse(s):new Function("return ("+s+");")()`;
		expect(chartChunkProblems({ "assets/c.js": one }, [])).toEqual([]);
		expect(chartChunkProblems({ "assets/c.js": `${one};new Function("x")` }, [])).toHaveLength(1);
		expect(chartChunkProblems({ "assets/c.js": `${library};eval(code)` }, [])).toHaveLength(1);
		// A method of that name on an object is not the global.
		expect(chartChunkProblems({ "assets/c.js": `${library};vm.eval(code)` }, [])).toEqual([]);
	});
});
