/**
 * Builds the documentation site: `pnpm docs:build`, part of `pnpm check`.
 *
 * 1. the pages are written from `docs/` (generate.ts);
 * 2. Astro builds them into `apps/docs/dist`, with its telemetry off;
 * 3. the built site is checked (check.ts), and its headers are written (headers.ts).
 *
 * `--pages` stops after the first step, for `pnpm docs:dev`. `--from-main` refuses anything but a
 * clean checkout of `main` as GitHub has it: the build that is published.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readSite, scriptProblems, siteProblems, styleProblems } from "./check.ts";
import { generate } from "./generate.ts";
import { headersFile } from "./headers.ts";

const DIST = "apps/docs/dist";

const git = (...args: string[]) =>
	spawnSync("git", args, { encoding: "utf8" }).stdout?.trim() ?? "";

/** Why this checkout may not be published, or null. */
function notMain(): string | null {
	const fetched = spawnSync("git", ["fetch", "--quiet", "origin", "main"]);
	if (fetched.status !== 0) return "main could not be fetched";
	if (git("status", "--porcelain") !== "") return "the checkout has changes that are not committed";
	const head = git("rev-parse", "HEAD");
	return head !== "" && head === git("rev-parse", "FETCH_HEAD") ? null : "this commit is not main";
}

function main(): number {
	const wrong = process.argv.includes("--from-main") ? notMain() : null;
	if (wrong !== null) {
		process.stderr.write(`docs: not built to be published: ${wrong}\n`);
		return 1;
	}
	const pages = generate();
	process.stdout.write(`docs: ${pages} pages written from docs/\n`);
	if (process.argv.includes("--pages")) return 0;

	rmSync(DIST, { recursive: true, force: true });
	const built = spawnSync("pnpm", ["exec", "astro", "build"], {
		cwd: "apps/docs",
		stdio: "inherit",
		env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1" },
	});
	if (built.status !== 0) return built.status ?? 1;

	const site = readSite(DIST);
	const problems = [...siteProblems(site), ...scriptProblems(site)];
	for (const file of site.files) {
		if (file.endsWith(".css"))
			problems.push(...styleProblems(file, readFileSync(join(DIST, file), "utf8")));
	}
	if (site.pages.size < pages) problems.push(`${site.pages.size} pages built of ${pages}`);
	for (const problem of problems) process.stderr.write(`docs: ${problem}\n`);
	if (problems.length > 0) return 1;

	writeFileSync(join(DIST, "_headers"), headersFile());
	process.stdout.write(`docs: ${site.pages.size} pages built, every link leads somewhere\n`);
	return 0;
}

process.exitCode = main();
