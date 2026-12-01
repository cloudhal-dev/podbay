/**
 * D13: budgets. What the built app and the built Worker weigh, against a budget for each, so a
 * change that makes them heavier is seen and decided, not found later. It runs after the build
 * in `pnpm check`, on `dist/`:
 *
 * - **the app's first load**: the files `index.html` names (its script and its style) and every
 *   script they import before anything runs (a static `import`, followed through the chunks;
 *   an `import()` loads later and is not counted), gzip-compressed, as the browser downloads them;
 * - **the whole app**: every script and style under `dist/client/assets`, gzip-compressed;
 * - **the Worker**: every script of `dist/worker`, gzip-compressed (source maps not counted).
 *
 * A budget is the size measured when it was set, with room for ordinary growth: about five per
 * cent, rounded up to the next 10 KiB. Raising one is a decision written in the pull request that
 * needs it, with the reason; lowering one after a change made things lighter is always right.
 * Not a budget here: the CPU time of the `email` handler (docs/status.md, section 2).
 *
 * It also holds the chart library where ADR-0019 (decision 7) puts it, which only a build can
 * show (`chartChunkProblems`): the chunks that hold echarts or ZRender are not part of the first load,
 * where the mail screens are, and together they hold no `eval(` and at most one call of the
 * `Function` constructor, with or without `new`: the one echarts keeps for map data given as
 * text, which runs only where `JSON.parse` is missing (`GeoJSONResource`). The build of
 * 2026-11-30 holds none (the bundler left that file out); one is allowed so that a build that
 * keeps it passes, a second is refused.
 *
 *   node scripts/budgets.ts         check (after pnpm build)
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { gzipSync } from "node:zlib";

const KIB = 1024;

/**
 * Text that only the chart library's code holds: the attribute echarts marks its element with,
 * and the one ZRender marks a canvas layer with. A minifier keeps both, as strings.
 */
export const CHART_MARKS = ["_echarts_instance_", "data-zr-dom-id"] as const;

/**
 * What is wrong with where the chart library is in a build: `scripts` maps each script's path to
 * its text, `first` is the first load. Refused: no chunk holds it (the marks moved, or the
 * charts were taken out without this), one of the first load holds it, and an `eval(` or a
 * second call of `Function` (`new Function(` or `Function(`) in the chunks that hold it.
 */
export function chartChunkProblems(
	scripts: Readonly<Record<string, string>>,
	first: readonly string[],
): string[] {
	const holding = Object.keys(scripts)
		.filter((path) => CHART_MARKS.some((mark) => scripts[path]?.includes(mark)))
		.sort();
	if (holding.length === 0) {
		return ["charts: no script holds the chart library; ADR-0019 decision 7 cannot be checked"];
	}
	const problems: string[] = [];
	for (const path of holding) {
		if (first.includes(path)) {
			problems.push(
				`charts: ${path} holds the chart library and is part of the first load (ADR-0019)`,
			);
		}
	}
	let functions = 0;
	for (const path of holding) {
		const text = scripts[path] ?? "";
		// `new Function(` and `Function(` alike: the name, not after a word, a `$` or a dot.
		functions += text.match(/(?<![\w$.])Function\s*\(/g)?.length ?? 0;
		if (/(?<![\w$.])eval\s*\(/.test(text)) {
			problems.push(`charts: ${path} calls eval (ADR-0019)`);
		}
	}
	if (functions > 1) {
		problems.push(
			`charts: the chart library's chunks hold ${functions} calls of Function, at most 1 (ADR-0019)`,
		);
	}
	return problems;
}

/** The budgets in bytes, gzip-compressed, and when each was set. */
export const BUDGETS = {
	/** Set 2026-11-30 at 619,744 bytes measured (the entry script and its style). */
	firstLoad: 640 * KIB,
	/**
	 * Set 2026-11-30 at 760,588 bytes measured. Raised 2026-11-30 at 993,636 bytes measured, with
	 * the same five per cent of room: ADR-0019 accepted echarts for the figures' charts, whose
	 * chunk (220,455 bytes) is loaded lazily by the screens that show a chart and is not part of
	 * the first load, which did not move.
	 */
	app: 1020 * KIB,
	/**
	 * Set 2026-11-30 at 1,581,255 bytes measured. Re-set 2026-12-01 by the project lead's decision
	 * at 1,655,003 bytes measured, to 2.5 MiB: the platform limits a Worker by its uncompressed
	 * size only, 64 MiB (`limit.workers.script_size` in docs/cloudflare/ledger.json), and the
	 * build was 6.9 MB uncompressed then. The Worker's size says nothing about how much mail a
	 * mailbox holds, and five per cent of room stopped every change to the Worker. The budget stays
	 * as a guard against a large library entering by mistake.
	 */
	worker: 2560 * KIB,
} as const;

export type Budget = keyof typeof BUDGETS;

const CLIENT = "dist/client";
const WORKER = "dist/worker";

/** Every file under a directory, as paths relative to it. */
function filesUnder(dir: string): string[] {
	return readdirSync(dir, { recursive: true, encoding: "utf8" })
		.filter((name) => statSync(join(dir, name)).isFile())
		.map((name) => name.split("\\").join("/"));
}

export const gzipped = (bytes: Uint8Array): number => gzipSync(bytes, { level: 9 }).byteLength;

/** The paths `index.html` loads before anything runs: its module scripts and its styles. */
export function entries(html: string): string[] {
	const found = [
		...html.matchAll(/<script\b[^>]*\bsrc="\/([^"]+)"/g),
		...html.matchAll(/<link\b[^>]*\brel="(?:stylesheet|modulepreload)"[^>]*\bhref="\/([^"]+)"/g),
		...html.matchAll(/<link\b[^>]*\bhref="\/([^"]+)"[^>]*\brel="(?:stylesheet|modulepreload)"/g),
	].map((match) => match[1] ?? "");
	return [...new Set(found)].filter((path) => /\.(?:js|css)$/.test(path));
}

/** The chunks a script imports statically, as paths beside it. `import()` is not one. */
export function staticImports(script: string): string[] {
	const found = [
		...script.matchAll(/\bimport\s*(?:[\w$*{}\s,]+?\s*from\s*)?["']\.\/([^"']+\.js)["']/g),
		...script.matchAll(/\bexport\s*(?:\*|\{[^}]*\})\s*from\s*["']\.\/([^"']+\.js)["']/g),
	].map((match) => match[1] ?? "");
	return [...new Set(found)];
}

/** The first load: the entries and every chunk they import statically, each once. */
export function firstLoad(html: string, readAsset: (path: string) => string): string[] {
	const seen = new Set<string>();
	const queue = entries(html);
	while (queue.length > 0) {
		const path = queue.shift() ?? "";
		if (seen.has(path)) continue;
		seen.add(path);
		if (!path.endsWith(".js")) continue;
		const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
		for (const next of staticImports(readAsset(path))) queue.push(`${dir}${next}`);
	}
	return [...seen].sort();
}

export interface Measure {
	readonly firstLoad: number;
	readonly app: number;
	readonly worker: number;
	readonly firstLoadFiles: string[];
	/** Every script of the app, by its path, for `chartChunkProblems`. */
	readonly scripts: Record<string, string>;
}

export function measure(): Measure {
	const html = readFileSync(join(CLIENT, "index.html"), "utf8");
	const asset = (path: string) => readFileSync(join(CLIENT, path));
	const first = firstLoad(html, (path) => asset(path).toString("utf8"));
	const sum = (paths: string[], at: (path: string) => Uint8Array) =>
		paths.reduce((total, path) => total + gzipped(at(path)), 0);
	const appFiles = filesUnder(join(CLIENT, "assets"))
		.filter((name) => /\.(?:js|css)$/.test(name))
		.map((name) => `assets/${name}`);
	const workerFiles = filesUnder(WORKER).filter((name) => /\.(?:js|mjs)$/.test(name));
	return {
		firstLoad: sum(first, asset),
		app: sum(appFiles, asset),
		worker: sum(workerFiles, (path) => readFileSync(join(WORKER, path))),
		firstLoadFiles: first,
		scripts: Object.fromEntries(
			appFiles
				.filter((path) => path.endsWith(".js"))
				.map((path) => [path, asset(path).toString("utf8")]),
		),
	};
}

/** What is over its budget, and what is so far under it that the budget should come down. */
export function budgetProblems(measured: Record<Budget, number>, budgets = BUDGETS): string[] {
	const problems: string[] = [];
	for (const name of Object.keys(budgets) as Budget[]) {
		const size = measured[name];
		const budget = budgets[name];
		if (!Number.isFinite(size) || size <= 0) {
			problems.push(`${name}: nothing measured; run pnpm build first`);
		} else if (size > budget) {
			problems.push(
				`${name}: ${size.toLocaleString("en")} bytes gzip-compressed, over its budget of ${budget.toLocaleString("en")} (rule D13)`,
			);
		}
	}
	return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
	if (!existsSync(join(CLIENT, "index.html")) || !existsSync(WORKER)) {
		process.stderr.write("budgets: no build in dist/; run pnpm build first\n");
		process.exit(1);
	}
	const measured = measure();
	for (const name of Object.keys(BUDGETS) as Budget[]) {
		const share = Math.round((measured[name] / BUDGETS[name]) * 100);
		process.stdout.write(
			`${name}: ${measured[name].toLocaleString("en")} of ${BUDGETS[name].toLocaleString("en")} bytes (${share}%)\n`,
		);
	}
	process.stdout.write(
		`first load: ${measured.firstLoadFiles.map((f) => relative("assets", f)).join(", ")}\n`,
	);
	const problems = [
		...budgetProblems(measured),
		...chartChunkProblems(measured.scripts, measured.firstLoadFiles),
	];
	for (const p of problems) process.stderr.write(`budgets: ${p}\n`);
	process.exitCode = problems.length === 0 ? 0 : 1;
}
