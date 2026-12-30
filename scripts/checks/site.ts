/**
 * ADR-0050: the documentation site (`apps/docs/`) is static files and nothing else, and shares
 * nothing with a running Podbay. This check fails when:
 *
 * - `apps/docs/wrangler.jsonc` is anything but the configuration below: no Worker script, no
 *   binding, no variable, no environment, one hostname, and a name of its own. A key is allowed
 *   here by name, so a new one is a decision and never a slip;
 * - the site has a second Wrangler configuration;
 * - a page made from `docs/` is committed: `docs/` is the one source;
 * - the site imports the app, a module, or a package other than the response headers', or
 *   anything outside the site imports the site.
 */
import { existsSync } from "node:fs";
import { posix } from "node:path";
import { unreadImports, wideSpecs } from "./imports.ts";
import { parseJsonc } from "./ledger.ts";
import { type Check, read, repoFiles } from "./lib.ts";

export const SITE_ROOT = "apps/docs/";
export const SITE_WRANGLER = "apps/docs/wrangler.jsonc";
const PAGES = "apps/docs/src/content/docs/";
/** The one page written by hand. */
const HOME = `${PAGES}index.mdx`;

/** What the configuration holds, exactly; `compatibility_date` is a date of its own. */
const CONFIGURATION: Readonly<Record<string, unknown>> = {
	$schema: "../../node_modules/wrangler/config-schema.json",
	name: "podbay-docs",
	workers_dev: false,
	preview_urls: false,
	routes: [{ pattern: "podbay.cloudhal.dev", custom_domain: true }],
	assets: { directory: "./dist", not_found_handling: "404-page" },
};

export function configurationProblems(config: unknown): string[] {
	if (typeof config !== "object" || config === null) return [`${SITE_WRANGLER}: is not an object`];
	const found = new Map(Object.entries(config));
	const problems: string[] = [];
	const date = found.get("compatibility_date");
	if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
		problems.push(`${SITE_WRANGLER}: has no compatibility_date`);
	}
	found.delete("compatibility_date");
	for (const [key, wanted] of Object.entries(CONFIGURATION)) {
		if (JSON.stringify(found.get(key)) !== JSON.stringify(wanted)) {
			problems.push(`${SITE_WRANGLER}: "${key}" is not ${JSON.stringify(wanted)}`);
		}
		found.delete(key);
	}
	for (const key of found.keys()) {
		problems.push(`${SITE_WRANGLER}: has "${key}"; the site is static files alone (ADR-0050)`);
	}
	return problems;
}

/** Files of the site that may not be in the repository. */
export function fileProblems(files: readonly string[]): string[] {
	const problems: string[] = [];
	for (const file of files) {
		if (!file.startsWith(SITE_ROOT)) continue;
		if (/^wrangler.*\.(jsonc|json|toml)$/.test(posix.basename(file)) && file !== SITE_WRANGLER) {
			problems.push(`${file}: a second Wrangler configuration of the site`);
		}
		if (file.startsWith(PAGES) && file !== HOME) {
			problems.push(`${file}: a page is made from docs/ when the site is built, never committed`);
		}
	}
	return problems;
}

/** What a file of the site may import from the repository, beside its own files. */
const ALLOWED = [
	/^@podbay\/platform\/security-headers$/,
	/^scripts\/checks\/(docs|lib)\.ts$/,
	/^docs\/images\//,
];

/** Every string that is a relative path, wherever it stands: a glob, a style, a list of files. */
const RELATIVE = /(["'`(])(\.\.?\/[^"'`)\s]*)/g;

export function siteImportProblems(file: string, source: string): string[] {
	const inSite = file.startsWith(SITE_ROOT);
	const problems = inSite ? unreadImports(file, source) : [];
	const specs = new Set(wideSpecs(source));
	if (inSite) for (const match of source.matchAll(RELATIVE)) specs.add(match[2] ?? "");
	for (const spec of specs) {
		const path = spec.startsWith(".") ? posix.join(posix.dirname(file), spec) : spec;
		const toSite = path.startsWith(SITE_ROOT) || /^@podbay\/docs(\/|$)/.test(path);
		if (!inSite) {
			if (toSite) problems.push(`${file}: imports ${spec} of the documentation site`);
			continue;
		}
		if (toSite || ALLOWED.some((one) => one.test(path))) continue;
		if (spec.startsWith(".") || spec.startsWith("@podbay/") || /^[~#/]/.test(spec)) {
			problems.push(`${file}: imports ${spec}; the site takes nothing from the app (ADR-0050)`);
		}
	}
	return problems;
}

export const check: Check = {
	name: "site",
	run() {
		const files = repoFiles().filter((file) => existsSync(file));
		const problems = fileProblems(files);
		if (!files.includes(SITE_WRANGLER)) problems.push(`${SITE_WRANGLER}: is missing`);
		else problems.push(...configurationProblems(parseJsonc(read(SITE_WRANGLER))));
		for (const file of files) {
			// The tests try the site's own code, and nothing ships from them.
			if (file.startsWith("test/") || !/\.(ts|tsx|mts|js|mjs|mdx|astro|css)$/.test(file)) continue;
			problems.push(...siteImportProblems(file, read(file)));
		}
		return problems;
	},
};
