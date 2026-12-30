/**
 * Reads the built site and says what is wrong with it: a link that leads nowhere, a heading that
 * is not there, anything loaded from another host, and a script or a style the content policy
 * would refuse. The build fails on any of it.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS, scriptHash } from "./headers.ts";
import { REPOSITORY, SITE } from "./pages.ts";

const TAG =
	/<([a-zA-Z][\w:-]*)((?:[\s/]+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/g;
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script[^>]*>/gi;

export interface Tag {
	readonly name: string;
	readonly attributes: ReadonlyMap<string, string>;
}

const decode = (value: string) =>
	value
		.replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
			String.fromCodePoint(Number.parseInt(hex, 16)),
		)
		.replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
		.replace(/&quot;/g, '"')
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&");

/** Every element of a page, what is inside a script not read as one. */
export function tagsOf(html: string): Tag[] {
	const markup = html.replace(SCRIPT, "<script$1></script>").replace(/<!--[\s\S]*?-->/g, "");
	return [...markup.matchAll(TAG)].map((match) => ({
		name: (match[1] ?? "").toLowerCase(),
		attributes: new Map(
			[...(match[2] ?? "").matchAll(ATTRIBUTE)].map((one) => [
				(one[1] ?? "").toLowerCase(),
				decode(one[2] ?? one[3] ?? one[4] ?? ""),
			]),
		),
	}));
}

/** The text of every inline script that runs; data (`application/ld+json`) does not. */
export function inlineScripts(html: string): string[] {
	return [...html.matchAll(SCRIPT)]
		.filter(([, attributes = ""]) => !/\ssrc\s*=/.test(attributes))
		.filter(([, attributes = ""]) => {
			const type = /\stype\s*=\s*["']?([^"'\s>]+)/.exec(attributes)?.[1];
			return type === undefined || type === "module" || type === "text/javascript";
		})
		.map((match) => match[2] ?? "");
}

/** A site as the check reads it: the text of each page, and every file, by path from its root. */
export interface Built {
	readonly pages: ReadonlyMap<string, string>;
	readonly files: ReadonlySet<string>;
	/** Whether a path is in the repository, for the links to it on GitHub. */
	inRepository(path: string): boolean;
}

/** Elements whose address the browser loads by itself, and links it does not follow by itself. */
const isLoaded = (tag: Tag) =>
	tag.name === "link"
		? !/^(canonical|alternate|sitemap)$/.test(tag.attributes.get("rel") ?? "")
		: tag.name !== "a";

/** Inline scripts that are not on the list, and names on the list that no page holds any more. */
export function scriptProblems(
	site: Pick<Built, "pages">,
	listed: readonly string[] = Object.keys(SCRIPTS),
): string[] {
	const problems = new Set<string>();
	const found = new Set<string>();
	for (const [page, html] of site.pages) {
		for (const script of inlineScripts(html)) {
			const hash = scriptHash(script);
			found.add(hash);
			if (listed.includes(hash)) continue;
			const start = script.trim().slice(0, 80);
			problems.add(`${page}: an inline script not in SCRIPTS (site/headers.ts): ${hash} ${start}`);
		}
	}
	for (const hash of listed) {
		if (!found.has(hash))
			problems.add(`site/headers.ts: SCRIPTS names ${hash}, which no page holds`);
	}
	return [...problems];
}

/** Elements that act by themselves or take what a reader types, which no page of the site needs. */
const REFUSED = new Set(["style", "iframe", "frame", "object", "embed", "base", "form", "portal"]);

export function siteProblems(site: Built): string[] {
	const tags = new Map([...site.pages].map(([path, html]) => [path, tagsOf(html)]));
	const ids = new Map(
		[...tags].map(([path, all]) => [path, new Set(all.map((tag) => tag.attributes.get("id")))]),
	);
	const problems: string[] = [];
	for (const [page, all] of tags) {
		const wrong = (what: string) => problems.push(`${page}: ${what}`);
		for (const tag of all) {
			// The page of a missing address is served at that address and has none of its own.
			if (page === "404.html" && tag.attributes.get("rel") === "canonical") continue;
			for (const name of tag.attributes.keys()) {
				if (name.startsWith("on")) wrong(`an ${name} attribute, which the content policy refuses`);
			}
			if (REFUSED.has(tag.name)) wrong(`a <${tag.name}> element`);
			if (tag.name === "meta" && tag.attributes.has("http-equiv")) wrong("a <meta http-equiv>");
			const addresses = ["href", "src", "poster", "data"]
				.map((name) => tag.attributes.get(name))
				.concat(
					(tag.attributes.get("srcset") ?? "").split(",").map((one) => one.trim().split(/\s/)[0]),
				)
				.filter((one): one is string => one !== undefined && one !== "");
			for (const address of addresses) {
				const problem = addressProblem(page, tag, address, site, ids);
				if (problem !== null) wrong(problem);
			}
		}
	}
	return [...new Set(problems)];
}

function addressProblem(
	page: string,
	tag: Tag,
	address: string,
	site: Built,
	ids: ReadonlyMap<string, ReadonlySet<string | undefined>>,
): string | null {
	const own = address === SITE || address.startsWith(`${SITE}/`);
	if (/^[a-z][a-z0-9+.-]*:/i.test(address) && !own) {
		if (address.startsWith("data:image/")) return null;
		if (isLoaded(tag)) return `<${tag.name}> loads ${address} from another place`;
		if (!/^(https?|mailto):/.test(address)) return `a link to ${address}`;
		const inTree = address.startsWith(`${REPOSITORY}/`)
			? /^\/(?:blob|tree|edit)\/main\/([^#?]+)/.exec(address.slice(REPOSITORY.length))?.[1]
			: undefined;
		return inTree === undefined || site.inRepository(inTree)
			? null
			: `a link to ${address}, which is not in the repository`;
	}
	if (address.startsWith("//")) return `<${tag.name}> names ${address}, another host`;
	const [path = "", fragment] = (own ? address.slice(SITE.length) || "/" : address).split("#", 2);
	if (path !== "" && !path.startsWith("/")) return `a relative link, ${address}`;
	const file =
		path === "" ? page : path.endsWith("/") ? `${path.slice(1)}index.html` : path.slice(1);
	if (!site.files.has(file)) return `a link to ${address}, which is not on the site`;
	if (fragment && !ids.get(file)?.has(decodeURIComponent(fragment))) {
		return `a link to ${address}, a heading that is not there`;
	}
	return null;
}

/** What a style sheet loads from another host. */
export function styleProblems(file: string, css: string): string[] {
	const found = [...css.matchAll(/(?:url\(|@import)\s*["']?\s*((?:https?:)?\/\/[^"')\s]+)/gi)];
	return found.map((match) => `${file}: loads ${match[1]} from another place`);
}

/** Reads a built site from its directory. */
export function readSite(dir: string): Built {
	const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
		.map((name) => name.split("\\").join("/"))
		.filter((name) => statSync(join(dir, name)).isFile());
	const html = files.filter((name) => name.endsWith(".html"));
	return {
		files: new Set(files),
		pages: new Map(html.map((name) => [name, readFileSync(join(dir, name), "utf8")])),
		inRepository: existsSync,
	};
}
