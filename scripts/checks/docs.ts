/**
 * D14: every relative link in the repository's Markdown resolves to a file, and its anchor exists.
 *
 * An accepted decision is never edited (docs/adr/README.md), so a link in one to a file that has
 * moved since cannot follow it. Such a link is read through `MOVED`, the record of each move
 * (ADR-0018's moves), and must resolve to the file at its new path: a link a record makes to a
 * file that is gone, and was not moved, still fails. Every other document follows the file.
 *
 * And every row of a table has as many cells as its header: a `|` inside a cell, in code too, is
 * written `\|`, or the rest of the row moves into the wrong column.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { type Check, read, repoFiles } from "./lib.ts";

/** Files that moved, from their old path to their new one, for the links of accepted records. */
export const MOVED: Readonly<Record<string, string>> = {
	"shared/security-headers.ts": "packages/platform/security-headers.ts",
};

/**
 * Where a link resolves: the path it names, or, in an accepted record (`docs/adr/`), the new path
 * of a file `MOVED` names. Null when neither exists.
 */
export function resolvedLink(
	file: string,
	target: string,
	exists: (path: string) => boolean = existsSync,
): string | null {
	const resolved = target === "" ? file : path.normalize(path.join(path.dirname(file), target));
	if (exists(resolved)) return resolved;
	const moved = file.startsWith("docs/adr/") ? MOVED[resolved] : undefined;
	return moved !== undefined && exists(moved) ? moved : null;
}

function slug(heading: string): string {
	return heading
		.trim()
		.toLowerCase()
		.replace(/[`*]/g, "")
		.replace(/[^\p{L}\p{N}\- ]/gu, "")
		.replace(/ /g, "-");
}

function anchors(markdown: string): Set<string> {
	const found = new Set<string>();
	for (const match of markdown.matchAll(/^#+\s+(.*)$/gm)) found.add(slug(match[1] ?? ""));
	return found;
}

/** Links outside fenced code blocks and inline code. */
function links(markdown: string): string[] {
	const prose = markdown.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
	return [...prose.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1] ?? "");
}

/** The lines of the tables' rows that do not have as many cells as their header. */
export function unevenRows(markdown: string): number[] {
	const uneven: number[] = [];
	let cells = 0;
	let fenced = false;
	markdown.split("\n").forEach((line, index) => {
		if (/^\s*```/.test(line)) fenced = !fenced;
		if (fenced || !/^\s*\|/.test(line)) {
			cells = 0;
			return;
		}
		const found = (line.trim().replace(/\\./g, "").match(/\|/g) ?? []).length;
		if (cells === 0) cells = found;
		else if (found !== cells) uneven.push(index + 1);
	});
	return uneven;
}

export const check: Check = {
	name: "docs",
	run() {
		const problems: string[] = [];
		const markdown = repoFiles().filter((f) => f.endsWith(".md") && existsSync(f));
		for (const file of markdown) {
			for (const line of unevenRows(read(file))) {
				problems.push(`${file}:${line}: a table row with more or fewer cells than its header`);
			}
			for (const link of links(read(file))) {
				if (/^[a-z][a-z0-9+.-]*:/i.test(link)) continue;
				const [target = "", fragment] = link.split("#", 2);
				const resolved = resolvedLink(file, target);
				if (resolved === null) {
					problems.push(`${file}: link to ${link} does not resolve`);
					continue;
				}
				if (fragment && resolved.endsWith(".md") && !anchors(read(resolved)).has(fragment)) {
					problems.push(`${file}: ${link} names a heading that does not exist`);
				}
			}
		}
		return problems;
	},
};
