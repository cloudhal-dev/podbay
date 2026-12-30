/**
 * Writes the pages of the site from `docs/` into `apps/docs/src/content/docs/`, where Starlight
 * reads them. What it writes is not committed (`.gitignore`): `docs/` is the one source. Run from
 * the repository's root, as every command is.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { repoFiles } from "../../../scripts/checks/lib.ts";
import {
	convertBody,
	frontMatter,
	indexProblems,
	RECORD_FILE,
	type RecordState,
	recordState,
	titleAndBody,
	type World,
} from "./convert.ts";
import { GROUPS, NOT_PAGES, RECORDS_INDEX, REPOSITORY } from "./pages.ts";

const OUT = "apps/docs/src/content/docs";
/** The pages written by hand, which stay. */
const OWN = new Set(["index.mdx"]);
const BADGES: Partial<Record<RecordState, { text: string; variant: string }>> = {
	Proposed: { text: "Proposed", variant: "caution" },
	Superseded: { text: "Superseded", variant: "danger" },
};

export function generate(): number {
	const files = repoFiles().filter((file) => existsSync(file));
	const documents = files.filter((file) => file.startsWith("docs/") && file.endsWith(".md"));
	const pages = [...GROUPS.flatMap((group) => group.pages), RECORDS_INDEX];
	const slugs = new Map(pages.map((page) => [page.source, page.slug]));
	const records = documents.filter((file) => RECORD_FILE.test(file));
	for (const file of records) slugs.set(file, `adr/${basename(file, ".md")}`);

	const undecided = documents.filter((file) => !slugs.has(file) && !(file in NOT_PAGES));
	if (undecided.length > 0) {
		throw new Error(`neither a page nor in NOT_PAGES (site/pages.ts): ${undecided.join(", ")}`);
	}

	const tracked = new Set(files);
	const world: World = {
		slugOf: (path) => slugs.get(path),
		exists: existsSync,
		tracked: (path) => {
			if (tracked.has(path)) return "file";
			return files.some((file) => file.startsWith(`${path}/`)) ? "directory" : null;
		},
	};

	mkdirSync(OUT, { recursive: true });
	for (const name of readdirSync(OUT)) {
		if (!OWN.has(name)) rmSync(join(OUT, name), { recursive: true });
	}
	const write = (source: string, slug: string, fields: Record<string, unknown>) => {
		const { title, body } = titleAndBody(source, readFileSync(source, "utf8"));
		// One file, not a directory with an index: the sidebar would show the directory as a group.
		const file = join(OUT, `${slug}.md`);
		mkdirSync(dirname(file), { recursive: true });
		const matter = frontMatter({ title: title.replace(/^Podbay: (.)/, upperFirst), ...fields });
		writeFileSync(file, matter + convertBody(source, body, world));
	};

	for (const { source, slug, description, label } of pages) {
		const editUrl = `${REPOSITORY}/edit/main/${source}`;
		// The sidebar names these pages one by one (astro.config.ts); only the records are listed by
		// their directory, where their own list would stand among them.
		write(source, slug, { description, editUrl, sidebar: { label, hidden: slug === "adr" } });
	}
	const states = new Map<string, RecordState>();
	for (const source of records) {
		const text = readFileSync(source, "utf8");
		const number = RECORD_FILE.exec(source)?.[1] ?? "";
		const state = recordState(source, text);
		states.set(basename(source), state);
		const { title } = titleAndBody(source, text);
		const badge = BADGES[state];
		write(source, `adr/${basename(source, ".md")}`, {
			description: `Podbay's decision record ${number}. Status: ${state.toLowerCase()}.`,
			// An accepted record is never edited, so no page of one offers it.
			editUrl: false,
			sidebar: {
				label: title.replace(/^ADR-(\d{4}): /, "$1 "),
				order: Number(number),
				...(badge === undefined ? {} : { badge }),
			},
		});
	}
	const problems = indexProblems(readFileSync(RECORDS_INDEX.source, "utf8"), states);
	if (problems.length > 0) throw new Error(problems.join("\n"));
	return pages.length + records.length;
}

function upperFirst(_: string, first: string): string {
	return first.toUpperCase();
}
