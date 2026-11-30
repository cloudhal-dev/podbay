/**
 * D10: generated files are never edited by hand. Each generated file of the repository is in
 * `GENERATED` with the command that writes it and the check that writes it again and fails on a
 * difference; this check holds the list itself:
 *
 * - a file that says in its first lines that it is generated must be in the list, so a new
 *   generated file cannot arrive without a drift check;
 * - every file of the list that is kept in git exists;
 * - a file the list says is never kept (`worker-configuration.d.ts`) is ignored by git and not
 *   tracked, and the command that writes it runs first in `pnpm typecheck`, so it is written
 *   again on every run and a hand edit lasts until the next one;
 * - the lockfile is installed frozen in every workflow, so a lockfile that pnpm would write
 *   differently fails CI.
 *
 * The comparisons themselves are the checks the list names: `pnpm static headers` (the file
 * against `apps/podbay/shared/page-headers.ts`) and `pnpm static auth-ddl` (the auth tables,
 * column by column, against what Better Auth generates); test/unit/generated.test.ts holds that
 * each check the list names is one `pnpm static` runs.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { type Check, read, readJson, repoFiles } from "./lib.ts";

export interface Generated {
	/** The command that writes the file. */
	readonly by: string;
	/** What compares it with a fresh copy: a `pnpm static` check, or how it is kept out of git. */
	readonly held: string;
	/** True for a file that is written on every run and never kept in git. */
	readonly untracked?: true;
}

export const GENERATED: Readonly<Record<string, Generated>> = {
	"apps/podbay/public/_headers": { by: "node scripts/checks/headers.ts --write", held: "headers" },
	"migrations/0001_auth.sql": { by: "node scripts/auth-ddl.ts", held: "auth-ddl" },
	"migrations/0005_second_step.sql": { by: "node scripts/auth-ddl.ts --delta", held: "auth-ddl" },
	"worker-configuration.d.ts": {
		by: "wrangler types",
		held: "written by pnpm typecheck before the compiler reads it",
		untracked: true,
	},
	"pnpm-lock.yaml": { by: "pnpm install", held: "pnpm install --frozen-lockfile in CI" },
};

/** The words by which a file says that it is generated, in its first lines: written with a capital, as the generated files write them; prose about generating says it in lower case. */
const SAYS_GENERATED = /\bGenerated\s+(?:from|by)\b/;
const HEAD_LINES = 5;

/** Whether a file's first lines say it is generated. */
export function saysGenerated(source: string): boolean {
	return SAYS_GENERATED.test(source.split("\n").slice(0, HEAD_LINES).join("\n"));
}

/** Files that say they are generated and are not in the list. */
export function unlisted(
	files: { path: string; source: string }[],
	list: Readonly<Record<string, Generated>>,
): string[] {
	return files
		.filter(({ path, source }) => !(path in list) && saysGenerated(source))
		.map(
			({ path }) =>
				`${path} says it is generated and no check writes it again: add it to GENERATED in scripts/checks/generated.ts with its drift check (rule D10)`,
		);
}

/** The list against the repository: what is kept exists, what is never kept is not kept. */
export function listProblems(
	list: Readonly<Record<string, Generated>>,
	tracked: Set<string>,
	ignored: (path: string) => boolean,
	exists: (path: string) => boolean,
): string[] {
	const problems: string[] = [];
	for (const [path, file] of Object.entries(list)) {
		if (file.untracked) {
			if (tracked.has(path))
				problems.push(`${path} is written on every run and must not be in git`);
			if (!ignored(path)) problems.push(`${path} must be ignored by git (.gitignore)`);
		} else if (!exists(path)) {
			problems.push(`${path} is in GENERATED and does not exist`);
		}
	}
	return problems;
}

/** `pnpm typecheck` writes the types again before the compiler reads them. */
export function typecheckProblems(typecheck: string | undefined): string[] {
	return /^wrangler types && /.test(typecheck ?? "")
		? []
		: [
				"the typecheck script must start with `wrangler types && `, so the generated types are fresh",
			];
}

/** Every `pnpm install` of the workflows keeps the lockfile as it is. */
export function lockfileProblems(workflows: { path: string; source: string }[]): string[] {
	const problems: string[] = [];
	let installs = 0;
	for (const { path, source } of workflows) {
		for (const line of source.split("\n")) {
			if (!/\bpnpm\s+(?:install|i)\b/.test(line)) continue;
			installs += 1;
			if (!/--frozen-lockfile\b/.test(line)) {
				problems.push(`${path}: "${line.trim()}" may write the lockfile; use --frozen-lockfile`);
			}
		}
	}
	if (installs === 0) problems.push("no workflow installs with --frozen-lockfile");
	return problems;
}

function ignoredByGit(path: string): boolean {
	try {
		execFileSync("git", ["check-ignore", "-q", "--no-index", path], { stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
}

export const check: Check = {
	name: "generated",
	run() {
		const all = repoFiles();
		const tracked = new Set(
			execFileSync("git", ["ls-files"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
				.split("\n")
				.filter((f) => f.length > 0),
		);
		const files = all
			.filter((path) => existsSync(path) && !/\.(png|ico|jpg|woff2?)$/.test(path))
			.map((path) => ({ path, source: read(path) }));
		const workflows = readdirSync(".github/workflows")
			.filter((f) => /\.ya?ml$/.test(f))
			.map((f) => ({ path: `.github/workflows/${f}`, source: read(`.github/workflows/${f}`) }));
		const scripts = readJson<{ scripts: Record<string, string> }>("package.json").scripts;
		return [
			...unlisted(files, GENERATED),
			...listProblems(GENERATED, tracked, ignoredByGit, existsSync),
			...typecheckProblems(scripts.typecheck),
			...lockfileProblems(workflows),
		];
	},
};

if (import.meta.url === `file://${process.argv[1]}`) {
	const problems = await check.run();
	for (const p of problems) process.stderr.write(`generated: ${p}\n`);
	process.exitCode = problems.length === 0 ? 0 : 1;
}
