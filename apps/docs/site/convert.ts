/**
 * Makes a page of the site from a document of the repository: pure text in, text out.
 *
 * A document has no front matter, and an accepted record is never edited, so what Starlight asks
 * for is made here: the title is the document's own first heading, which is taken out of the
 * text because the page shows its title itself.
 */
import { posix } from "node:path";
import { resolvedLink } from "../../../scripts/checks/docs.ts";
import { REPOSITORY } from "./pages.ts";

export const RECORD_FILE = /^docs\/adr\/(\d{4})-[a-z0-9-]+\.md$/;

export type RecordState = "Accepted" | "Proposed" | "Superseded";

/** What the converter needs to know of the repository; given, so a test can give another one. */
export interface World {
	/** The page of a document (its slug), or undefined when it has none. */
	slugOf(path: string): string | undefined;
	/** Whether a file or a directory is there. */
	exists(path: string): boolean;
	/** Whether git tracks the file, or a file under the directory: only then GitHub shows it. */
	tracked(path: string): "file" | "directory" | null;
}

/** The first heading's text, and the document without that line. */
export function titleAndBody(source: string, markdown: string): { title: string; body: string } {
	const match = /^# (.+)\n/.exec(markdown);
	if (match === null) throw new Error(`${source}: does not begin with a "# " heading`);
	// A title is plain text on the page, in the sidebar and in the tab: the marks of code go.
	return {
		title: (match[1] ?? "").trim().replaceAll("`", ""),
		body: markdown.slice(match[0].length).trimStart(),
	};
}

/** Applies `change` to the text outside fenced code and inline code. */
export function outsideCode(markdown: string, change: (text: string) => string): string {
	return markdown
		.split(/(^ *```[\s\S]*?^ *```|(?<![`\\])(`+)(?!`)[^\n]*?(?<!`)\2(?!`))/m)
		.reduce<string[]>((parts, part, index) => {
			// The split gives text, the code, and the code's own backticks (a group), in turn.
			if (index % 3 === 0) parts.push(change(part));
			else if (index % 3 === 1) parts.push(part);
			return parts;
		}, [])
		.join("");
}

/**
 * A document holds no markup: `Name <address>` is words. An automatic link (`<https://…>`) is
 * the one use of `<` that is not. This keeps words words. It is not what keeps a script out, since
 * what is code here and what is code to the Markdown processor can differ: check.ts is, which
 * reads the built pages.
 */
export function escapeMarkup(text: string): string {
	return text.replace(/<(?!https?:\/\/[^\s<>]+>)(?=[A-Za-z/!?])/g, "&lt;");
}

/** Where a link of `source` leads on the site: a page, or the file on GitHub. */
export function siteLink(source: string, link: string, world: World): string {
	if (/^[a-z][a-z0-9+.-]*:/i.test(link) || link.startsWith("#")) return link;
	const hash = link.indexOf("#");
	const target = hash === -1 ? link : link.slice(0, hash);
	const fragment = hash === -1 ? "" : link.slice(hash);
	const resolved = resolvedLink(source, target, world.exists);
	if (resolved === null) throw new Error(`${source}: the link to ${link} does not resolve`);
	const path = posix.normalize(resolved).replace(/\/$/, "");
	const slug = world.slugOf(path);
	if (slug !== undefined) return `/${slug}/${fragment}`;
	const kind = world.tracked(path);
	if (kind === null) {
		throw new Error(`${source}: links to ${link}, which git does not track, so GitHub has no page`);
	}
	return `${REPOSITORY}/${kind === "file" ? "blob" : "tree"}/main/${path}${fragment}`;
}

/** The document's text with its links leading to the site or to GitHub. */
export function convertBody(source: string, body: string, world: World): string {
	return outsideCode(body, (text) =>
		escapeMarkup(text).replace(
			/\]\(([^)\s]+)\)/g,
			(_, link: string) => `](${siteLink(source, link, world)})`,
		),
	);
}

/** A record's state, from its own "Status" line. */
export function recordState(source: string, markdown: string): RecordState {
	const state = /^- Status: \*\*(Accepted|Proposed|Superseded)\b/m.exec(markdown)?.[1];
	if (state === undefined) throw new Error(`${source}: has no "- Status: **…**" line that is read`);
	return state as RecordState;
}

/**
 * The list of the records (`docs/adr/README.md`) names every record once, with the state the
 * record itself has: the site shows both, so they cannot disagree.
 */
export function indexProblems(index: string, records: ReadonlyMap<string, RecordState>): string[] {
	const problems: string[] = [];
	const listed = new Map<string, string>();
	for (const row of index.matchAll(/^\| \[\d{4}\]\(([^)]+)\) \|.*\| ([^|]+) \|$/gm)) {
		const file = row[1] ?? "";
		if (listed.has(file)) problems.push(`docs/adr/README.md: lists ${file} twice`);
		listed.set(file, (row[2] ?? "").trim());
	}
	for (const [file, state] of records) {
		const said = listed.get(file);
		if (said === undefined) problems.push(`docs/adr/README.md: does not list ${file}`);
		else if (!said.startsWith(state)) {
			problems.push(`docs/adr/README.md: says "${said}" of ${file}, which says ${state}`);
		}
	}
	for (const file of listed.keys()) {
		if (!records.has(file)) problems.push(`docs/adr/README.md: lists ${file}, which is not there`);
	}
	return problems;
}

/** Front matter as JSON values, which YAML reads as they are. */
export function frontMatter(fields: Readonly<Record<string, unknown>>): string {
	const lines = Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
	return `---\n${lines.join("\n")}\n---\n`;
}
