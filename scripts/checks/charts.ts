/**
 * ADR-0019, decision 6: the charts' library stays in one module, which only two components load,
 * lazily, and nothing writes a chart's tooltip as HTML.
 *
 * - `echarts` (any of its entries) and Kumo's chart entry are imported by `CHART_MODULE` only;
 * - that module takes `TimeseriesChart` and `ChartPalette` from Kumo's chart entry and nothing
 *   else (Kumo's other charts write HTML tooltips themselves);
 * - no file takes a chart from `@cloudflare/kumo` itself: `Chart`, `TimeseriesChart`,
 *   `SankeyChart`, `BubbleMap`, `ChoroplethMap`, `GlobeMap`, `ChartLegend`, `ChartPalette`;
 * - no file takes either entry whole (`import * as`, `export * from`, or `import()`), which
 *   would hold every chart without naming one; the chart module neither, since it too is held
 *   to the two names above; and no file reaches past the package's entries into Kumo's files
 *   for its charts (a path under `@cloudflare/kumo/` that names a chart);
 * - the word `dangerousHtmlFormatter` is written nowhere, the chart module included;
 * - the chart module is reached by `import()` in `LAZY_MODULE` alone, never by a static import,
 *   and `LAZY_MODULE` is imported only by the screens that show a chart (`CHART_SCREENS`).
 *
 * The build is held too: `node scripts/budgets.ts` finds the chunks that hold the library and
 * refuses one that the first load reaches, or one with an `eval(` or a second call of `Function`.
 *
 *   node scripts/check-static.ts charts
 */
import { existsSync } from "node:fs";
import { type Check, read, repoFiles } from "./lib.ts";

export const CHART_MODULE = "packages/ui/charts/DailyChart.tsx";
/** The lazy entry of the design components' chart: `@podbay/ui/charts`. */
export const LAZY_MODULE = "packages/ui/charts/index.tsx";
/** The components that show a chart (decision 4: the Overview, and one mailbox's figures). */
export const CHART_SCREENS: readonly string[] = [
	"apps/podbay/app/admin/OverviewPage.tsx",
	"modules/mail/app/components/figures/MailboxFigures.tsx",
];

const SOURCE = /^(apps\/[^/]+\/(app|shared|workers)|modules|packages)\/.*\.(ts|tsx)$/;
const KUMO_CHART_ENTRY = "@cloudflare/kumo/components/chart";
const FROM_KUMO_CHART = new Set(["TimeseriesChart", "ChartPalette"]);
const KUMO_CHARTS = [
	"Chart",
	"TimeseriesChart",
	"SankeyChart",
	"BubbleMap",
	"ChoroplethMap",
	"GlobeMap",
	"ChartLegend",
	"ChartPalette",
];

/** Comments are prose about the rule, not code that breaks it. */
function withoutComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

interface Imported {
	readonly spec: string;
	/** The names it takes, by their exported names. */
	readonly names: string[];
	readonly dynamic: boolean;
	/** It takes the module whole: `* as`, `export *`, or `import()`. */
	readonly whole: boolean;
}

/** Every import of a file: its source, the names it takes, and whether it takes it whole. */
function importsOf(code: string): Imported[] {
	const found: Imported[] = [];
	for (const match of code.matchAll(
		/\b(?:import|export)\s+(type\s+)?([\s\S]*?)\s*from\s*["']([^"']+)["']/g,
	)) {
		const clause = match[2] ?? "";
		const names = [...(/\{([\s\S]*?)\}/.exec(clause)?.[1] ?? "").split(",")]
			.map((part) =>
				part
					.trim()
					.replace(/^type\s+/, "")
					.split(/\s+as\s+/)[0]
					?.trim(),
			)
			.filter((name): name is string => name !== undefined && name !== "");
		const whole = /(^|,)\s*\*(\s+as\s+[\w$]+)?\s*$/.test(clause.trim());
		found.push({ spec: match[3] ?? "", names, dynamic: false, whole });
	}
	for (const match of code.matchAll(/\bimport\s+["']([^"']+)["']/g)) {
		found.push({ spec: match[1] ?? "", names: [], dynamic: false, whole: false });
	}
	for (const match of code.matchAll(/\bimport\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g)) {
		found.push({ spec: match[1] ?? "", names: [], dynamic: true, whole: true });
	}
	return found;
}

const isEcharts = (spec: string) => spec === "echarts" || spec.startsWith("echarts/");
/** A path into Kumo's files for its charts, past the package's entries. */
const isDeepKumoChart = (spec: string) =>
	spec.startsWith("@cloudflare/kumo/") && spec !== KUMO_CHART_ENTRY && /chart/i.test(spec);
const namesChartModule = (spec: string) =>
	/(^|\/)charts\/DailyChart(\.tsx)?$|^\.\/DailyChart(\.tsx)?$/.test(spec);
const namesLazyModule = (spec: string, file: string) =>
	/^@podbay\/ui\/charts(\/index(\.tsx)?)?$/.test(spec) ||
	/(^|\/)packages\/ui\/charts(\/index(\.tsx)?)?$/.test(spec) ||
	(file.startsWith("packages/ui/charts/") && /^\.(\/index(\.tsx)?)?$/.test(spec));

export function chartProblems(file: string, source: string): string[] {
	if (!SOURCE.test(file)) return [];
	const code = withoutComments(source);
	const problems: string[] = [];
	if (/\bdangerousHtmlFormatter\b/.test(code)) {
		problems.push(`${file}: names dangerousHtmlFormatter; no chart tooltip is HTML (ADR-0019)`);
	}
	for (const { spec, names, dynamic, whole } of importsOf(code)) {
		if ((spec === "@cloudflare/kumo" || spec === KUMO_CHART_ENTRY) && whole) {
			problems.push(`${file}: takes ${spec} whole; take Kumo's components by name (ADR-0019)`);
		}
		if (isDeepKumoChart(spec)) {
			problems.push(`${file}: reaches into Kumo's files for its charts (${spec}) (ADR-0019)`);
		}
		if (isEcharts(spec) && file !== CHART_MODULE) {
			problems.push(`${file}: imports ${spec}; only ${CHART_MODULE} may (ADR-0019)`);
		}
		if (spec === KUMO_CHART_ENTRY) {
			if (file !== CHART_MODULE) {
				problems.push(`${file}: imports Kumo's chart entry; only ${CHART_MODULE} may (ADR-0019)`);
			}
			for (const name of names) {
				if (!FROM_KUMO_CHART.has(name)) {
					problems.push(`${file}: takes ${name} from Kumo's chart entry (ADR-0019)`);
				}
			}
		}
		if (spec === "@cloudflare/kumo") {
			for (const name of names) {
				if (KUMO_CHARTS.includes(name)) {
					problems.push(
						`${file}: takes ${name} from @cloudflare/kumo; charts are drawn by ${CHART_MODULE} (ADR-0019)`,
					);
				}
			}
		}
		if (namesChartModule(spec) && file !== CHART_MODULE) {
			if (file !== LAZY_MODULE || !dynamic) {
				problems.push(
					`${file}: loads the chart module; only ${LAZY_MODULE} may, by import() (ADR-0019)`,
				);
			}
		}
		if (
			namesLazyModule(spec, file) &&
			/^(apps|modules)\/[^/]+\/app\//.test(file) &&
			file !== LAZY_MODULE &&
			file !== CHART_MODULE &&
			!CHART_SCREENS.includes(file)
		) {
			problems.push(`${file}: shows a chart; only ${CHART_SCREENS.join(" and ")} do (ADR-0019)`);
		}
	}
	return problems;
}

export const check: Check = {
	name: "charts",
	run() {
		const problems: string[] = [];
		for (const file of repoFiles()) {
			if (existsSync(file)) problems.push(...chartProblems(file, read(file)));
		}
		return problems;
	},
};
