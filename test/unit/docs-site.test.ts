import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	type Built,
	inlineScripts,
	scriptProblems,
	siteProblems,
	styleProblems,
	tagsOf,
} from "../../apps/docs/site/check.ts";
import {
	convertBody,
	escapeMarkup,
	frontMatter,
	indexProblems,
	recordState,
	siteLink,
	titleAndBody,
	type World,
} from "../../apps/docs/site/convert.ts";
import { contentPolicy, headersFile, SCRIPTS, scriptHash } from "../../apps/docs/site/headers.ts";
import { REPOSITORY, SITE } from "../../apps/docs/site/pages.ts";
import { parseJsonc } from "../../scripts/checks/ledger.ts";
import {
	configurationProblems,
	fileProblems,
	SITE_WRANGLER,
	siteImportProblems,
} from "../../scripts/checks/site.ts";

const PAGES = new Map([
	["docs/roadmap.md", "roadmap"],
	["docs/adr/README.md", "adr"],
	["docs/adr/0001-first.md", "adr/0001-first"],
]);
const FILES = new Set([
	...PAGES.keys(),
	"docs/live-check.md",
	"docs/private.md",
	"packages/platform/log.ts",
	"packages/platform",
	"packages/platform/security-headers.ts",
]);
const world: World = {
	slugOf: (path) => PAGES.get(path),
	exists: (path) => FILES.has(path.replace(/\/$/, "")),
	tracked: (path) => {
		if (path === "docs/private.md") return null;
		return path === "packages/platform" ? "directory" : "file";
	},
};

describe("a page made from a document (ADR-0050)", () => {
	it("takes the title out of the text, and refuses a document without one", () => {
		expect(titleAndBody("a.md", "# The title\n\nWords.\n")).toEqual({
			title: "The title",
			body: "Words.\n",
		});
		expect(titleAndBody("a.md", "# From `docs/`\n").title).toBe("From docs/");
		expect(() => titleAndBody("a.md", "Words.\n")).toThrow("a.md");
	});

	it("leads a link to a page, with its heading, and any other file to GitHub", () => {
		const from = "docs/adr/0001-first.md";
		expect(siteLink(from, "../roadmap.md#2-next", world)).toBe("/roadmap/#2-next");
		expect(siteLink(from, "README.md", world)).toBe("/adr/");
		expect(siteLink(from, "#context", world)).toBe("#context");
		expect(siteLink(from, "https://example.org/a", world)).toBe("https://example.org/a");
		expect(siteLink(from, "../live-check.md", world)).toBe(
			`${REPOSITORY}/blob/main/docs/live-check.md`,
		);
		expect(siteLink(from, "../../packages/platform/", world)).toBe(
			`${REPOSITORY}/tree/main/packages/platform`,
		);
	});

	it("follows a file that moved for an accepted record only", () => {
		const old = "../../shared/security-headers.ts";
		expect(siteLink("docs/adr/0001-first.md", old, world)).toBe(
			`${REPOSITORY}/blob/main/packages/platform/security-headers.ts`,
		);
		expect(() => siteLink("docs/roadmap.md", "../shared/security-headers.ts", world)).toThrow(
			"does not resolve",
		);
	});

	it("stops at a link that leads nowhere, or to a file GitHub does not have", () => {
		expect(() => siteLink("docs/roadmap.md", "gone.md", world)).toThrow("does not resolve");
		expect(() => siteLink("docs/roadmap.md", "private.md", world)).toThrow("git does not track");
	});

	it("leaves code as it is, inline and fenced", () => {
		const code = "`[a](roadmap.md) <b>`\n\n```md\n[a](gone.md) <script>\n```\n";
		expect(convertBody("docs/adr/README.md", code, world)).toBe(code);
		expect(convertBody("docs/roadmap.md", "`x` [a](adr/README.md) `y`", world)).toBe(
			"`x` [a](/adr/) `y`",
		);
	});

	it("lets no document put an element into a page", () => {
		expect(escapeMarkup('"Name <a@b.test>" <script>x</script> <!-- c --> 1 < 2')).toBe(
			'"Name &lt;a@b.test>" &lt;script>x&lt;/script> &lt;!-- c --> 1 < 2',
		);
		expect(escapeMarkup("<https://example.org/a>")).toBe("<https://example.org/a>");
	});

	it("does not take an escaped backtick for the start of code", () => {
		const line = "\\`<script>x</script>\\`";
		expect(convertBody("docs/roadmap.md", line, world)).not.toContain("<script>");
	});

	it("writes front matter a title cannot break out of", () => {
		expect(frontMatter({ title: 'A "b": c\n---' })).toBe('---\ntitle: "A \\"b\\": c\\n---"\n---\n');
	});
});

describe("the list of decisions", () => {
	const index = (status: string) =>
		`| ADR | Title | Status |\n|---|---|---|\n| [0001](0001-first.md) | First | ${status} |\n`;

	it("reads a record's state from its own line", () => {
		expect(recordState("a.md", "# A\n\n- Status: **Proposed**, for #1\n")).toBe("Proposed");
		expect(() => recordState("a.md", "# A\n\n- Status: Draft\n")).toThrow("a.md");
	});

	it("must say what each record says of itself, and name each once", () => {
		const records = new Map([["0001-first.md", "Accepted" as const]]);
		expect(indexProblems(index("Accepted, 2026-11-17"), records)).toEqual([]);
		expect(indexProblems(index("Proposed"), records)).toHaveLength(1);
		expect(indexProblems("", records)).toHaveLength(1);
		expect(indexProblems(index("Accepted"), new Map())).toHaveLength(1);
		expect(indexProblems(index("Accepted").repeat(2), records)).toHaveLength(1);
	});
});

/** A site of one page beside the page it links to. */
function site(body: string): Built {
	return {
		files: new Set(["index.html", "roadmap/index.html", "a.css", "a.js"]),
		pages: new Map([
			["index.html", tagsOf(body)],
			["roadmap/index.html", tagsOf('<h2 id="next">Next</h2>')],
		]),
		inRepository: (path) => path === "docs/roadmap.md",
	};
}

describe("the built site", () => {
	it.each([
		'<a href="/roadmap/#next">x</a>',
		'<a href="https://example.org/">x</a>',
		`<a href="${REPOSITORY}/blob/main/docs/roadmap.md">x</a>`,
		`<link rel="canonical" href="${SITE}/">`,
		'<link rel="stylesheet" href="/a.css"><script type="module" src="/a.js"></script>',
		'<img src="data:image/svg+xml,x" alt="">',
	])("accepts %s", (html) => {
		expect(siteProblems(site(html))).toEqual([]);
	});

	it.each([
		['<a href="/gone/">x</a>', "not on the site"],
		['<a href="/roadmap/#gone">x</a>', "a heading that is not there"],
		['<a href="roadmap/">x</a>', "a relative link"],
		[`<a href="${SITE}/gone/">x</a>`, "not on the site"],
		[`<a href="${REPOSITORY}/blob/main/gone.md">x</a>`, "not in the repository"],
		['<a href="javascript:x">x</a>', "a link to javascript:x"],
		['<script src="https://cdn.example.org/a.js"></script>', "from another place"],
		['<link rel="stylesheet" href="https://fonts.example.org/a.css">', "from another place"],
		['<link rel="preconnect" href="//fonts.example.org">', "another host"],
		['<img src="https://example.org/pixel.gif" alt="">', "from another place"],
		['<img src="/a.css" srcset="/a.css 1x, https://example.org/b.png 2x" alt="">', "another place"],
		['<iframe src="/roadmap/"></iframe>', "a <iframe> element"],
		["<style>a{}</style>", "a <style> element"],
		['<button onclick="x()">x</button>', "an onclick attribute"],
		['<meta http-equiv="refresh" content="0;url=https://example.org/">', "a <meta http-equiv>"],
		['<form action="/x"></form>', "a <form> element"],
		['<img/src="https://example.org/a.png">', "from another place"],
	])("refuses %s", (html, words) => {
		expect(siteProblems(site(html)).join("\n")).toContain(words);
	});

	it("reads a page as a browser does, not as text", () => {
		const onload = (html: string) => siteProblems(site(html)).join("\n");
		// A comment ends where the parser ends it, and what follows one is an element.
		expect(onload("<!--><img src=x onerror=a()>-->")).toContain("an onerror attribute");
		expect(onload("<!-- a --!><img src=x onerror=a()> -->")).toContain("an onerror attribute");
		expect(onload("<!-<!-- a -->- <img src=x onerror=a()> -->")).toContain("an onerror attribute");
		expect(onload("<!-- <img src=x onerror=a()> -->")).toBe("");
		// A character reference in an address is read, and what a template holds is looked at.
		expect(onload('<a href="java&#115;cript:x">x</a>')).toContain("a link to javascript:x");
		expect(onload("<template><img src=/a.js onerror=a()></template>")).toContain("onerror");
		expect(onload('<svg><use xlink:href="https://example.org/a.svg#b"/></svg>')).toContain(
			"from another place",
		);
		expect(inlineScripts(tagsOf('<script data-a=" src=x">a()</script>'))).toEqual(["a()"]);
		expect(inlineScripts(tagsOf('<script type="text/ecmascript">a()</script>'))).toEqual(["a()"]);
	});

	it("reads a long hostile tag in a time that follows its length", () => {
		const time = (repeats: number) => {
			const html = `<A\t!=${"!/!=".repeat(repeats)}`;
			const start = performance.now();
			expect(tagsOf(`${html}><img src=/a.js onerror=a()>`).map((tag) => tag.name)).toContain("img");
			expect(tagsOf(html).length).toBeLessThan(5);
			return performance.now() - start;
		};
		time(1_000);
		expect(time(20_000)).toBeLessThan(5_000);
	});

	it("refuses a style sheet that loads from another host", () => {
		expect(styleProblems("a.css", '@import "https://x.example.org/a.css";')).toHaveLength(1);
		expect(styleProblems("a.css", "a{background:url(//x.example.org/a.png)}")).toHaveLength(1);
		expect(styleProblems("a.css", "a{background:url(/a.png)}")).toEqual([]);
	});
});

describe("the site's headers", () => {
	it("hashes the scripts that run and no data", () => {
		const html =
			'<script>a()</script><script src="/a.js"></script><script type="module">b()</script><script type="application/ld+json">{}</script>';
		expect(inlineScripts(tagsOf(html))).toEqual(["a()", "b()"]);
	});

	it("stops at a script that is not on the list, and at a name no page holds", () => {
		const pages = new Map([["a.html", tagsOf("<script>a()</script>")]]);
		const a = scriptHash("a()");
		expect(scriptProblems({ pages }, [a])).toEqual([]);
		expect(scriptProblems({ pages }, []).join()).toContain(a);
		expect(scriptProblems({ pages }, [a, scriptHash("b()")])).toHaveLength(1);
		const other = new Map([["a.html", tagsOf("<SCRIPT >b()</SCRIPT >")]]);
		expect(scriptProblems({ pages: other }, [])).toHaveLength(1);
	});

	it("let the page run the scripts on the list and reach nothing outside", () => {
		const policy = contentPolicy();
		expect(policy).toContain("default-src 'none'");
		for (const hash of Object.keys(SCRIPTS)) expect(policy).toContain(hash);
		const scripts = /script-src ([^;]+)/.exec(policy)?.[1] ?? "";
		expect(scripts).not.toMatch(/'unsafe-inline'|'unsafe-eval'|\*/);
		expect(policy).not.toMatch(/https?:|\*/);
		expect(policy).toContain("frame-ancestors 'none'");
	});

	it("are the app's own list for every path, none longer than Cloudflare reads", () => {
		const file = headersFile();
		expect(file).toMatch(/^\/\*\n {2}/);
		expect(file).toContain("  X-Content-Type-Options: nosniff\n");
		expect(file.toLowerCase()).toContain("  strict-transport-security: ");
		const many = Array.from({ length: 40 }, (_, i) => scriptHash(`s${i}`));
		expect(() => headersFile(many)).toThrow("_headers");
	});
});

describe("pnpm static site", () => {
	const config = parseJsonc(readFileSync(SITE_WRANGLER, "utf8")) as Record<string, unknown>;

	it("accepts the configuration as it is", () => {
		expect(configurationProblems(config)).toEqual([]);
	});

	it.each([
		["main", "worker.ts"],
		["d1_databases", [{ binding: "DB" }]],
		["vars", { A: "b" }],
		["env", { live: {} }],
		["name", "podbay"],
		["workers_dev", true],
		["routes", [{ pattern: "mail.cloudhal.dev", custom_domain: true }]],
		["assets", { directory: "./dist", binding: "ASSETS" }],
		["compatibility_date", undefined],
	])("refuses another %s", (key, value) => {
		expect(configurationProblems({ ...config, [key]: value })).toHaveLength(1);
	});

	it("refuses a committed page and a second configuration", () => {
		expect(fileProblems(["apps/docs/src/content/docs/index.mdx", SITE_WRANGLER])).toEqual([]);
		expect(fileProblems(["apps/docs/src/content/docs/roadmap.md"])).toHaveLength(1);
		expect(fileProblems(["apps/docs/wrangler.live.jsonc"])).toHaveLength(1);
	});

	it("keeps the site and the app apart, both ways", () => {
		const own = "apps/docs/site/headers.ts";
		expect(siteImportProblems(own, 'import a from "@podbay/platform/security-headers";')).toEqual(
			[],
		);
		expect(siteImportProblems(own, 'import a from "./pages.ts";')).toEqual([]);
		expect(siteImportProblems(own, 'import a from "@podbay/auth/store";')).toHaveLength(1);
		expect(
			siteImportProblems(own, 'import a from "../../podbay/shared/page-headers.ts";'),
		).toHaveLength(1);
		for (const source of [
			"await import(`../../../modules/mail/worker/index.ts`)",
			'import.meta.glob("../../../modules/**")',
			'customCss: ["../../podbay/app/index.css"]',
		]) {
			expect(siteImportProblems(own, source).length, source).toBeGreaterThan(0);
		}
		const style = "apps/docs/src/styles/site.css";
		expect(siteImportProblems(style, '@import "../../../podbay/app/index.css";')).toHaveLength(1);
		const app = "apps/podbay/workers/app.ts";
		expect(siteImportProblems(app, 'import a from "../../docs/site/pages.ts";')).toHaveLength(1);
	});
});

it("the site's one hand-written page is there", () => {
	expect(existsSync("apps/docs/src/content/docs/index.mdx")).toBe(true);
});

describe("where the site is built", () => {
	const text = (path: string) => readFileSync(path, "utf8");

	it("is a step of CI, and never of the release, which signs what is built beside it", () => {
		expect(text(".github/workflows/checks.yml")).toMatch(/^\s+- run: pnpm docs:build$/m);
		expect(text(".github/workflows/release.yml")).not.toContain("docs:build");
		const { scripts } = JSON.parse(text("package.json")) as { scripts: Record<string, string> };
		expect(scripts.check).not.toContain("docs");
		expect(scripts.build).not.toContain("docs");
	});
});
