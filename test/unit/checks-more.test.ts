import { describe, expect, it } from "vitest";
import { headersFile, PAGE_HEADERS } from "../../apps/podbay/shared/page-headers.ts";
import { API_HEADERS } from "../../packages/platform/security-headers.ts";
import { accountProblems } from "../../scripts/checks/account.ts";
import { compatProblems, MAX_AGE_DAYS } from "../../scripts/checks/compat.ts";
import { dialogProblems } from "../../scripts/checks/dialogs.ts";
import { MOVED, resolvedLink, unevenRows } from "../../scripts/checks/docs.ts";
import { headersProblems } from "../../scripts/checks/headers.ts";
import { htmlProblems } from "../../scripts/checks/html.ts";
import { secretProblems } from "../../scripts/checks/secrets.ts";

// Sample credentials are assembled at run time, so this file contains none.
const join = (...parts: string[]) => parts.join("");

describe("secrets", () => {
	it.each([
		["a private key", join("-----BEGIN ", "RSA PRIVATE KEY-----\nMIIE")],
		["a private key", join("-----BEGIN ", "PRIVATE KEY-----")],
		["a GitHub token", join("gh", "p_", "a".repeat(36))],
		["a GitHub fine-grained token", join("github", "_pat_", "A1".repeat(30))],
		["an AWS access key id", join("AKI", "A", "ABCDEFGHIJKLMNOP")],
		["an API key", join("s", "k-", "x".repeat(40))],
		["a Slack token", join("xox", "b-", "1234567890-abcdefghijkl")],
		["a Cloudflare credential", join("CLOUDFLARE_API_", 'TOKEN="', "t".repeat(40), '"')],
	])("finds %s", (what, text) => {
		expect(
			secretProblems("apps/podbay/workers/x.ts", `const v = ${JSON.stringify(text)};\n${text}`),
		).toContain(`apps/podbay/workers/x.ts: looks like ${what}`);
	});

	it("refuses a tracked environment file but allows its example", () => {
		expect(secretProblems(".dev.vars", "A=1")).toHaveLength(1);
		expect(secretProblems(".env.production", "A=1")).toHaveLength(1);
		expect(secretProblems("apps/x/.env", "A=1")).toHaveLength(1);
		expect(secretProblems(".dev.vars.example", "POLICY_AUD=")).toEqual([]);
	});

	it("does not flag ordinary code", () => {
		const code =
			'const token = env.SETUP_TOKEN;\nconst id = "0123456789abcdef";\n// see CLOUDFLARE_API_TOKEN in the docs';
		expect(secretProblems("apps/podbay/workers/x.ts", code)).toEqual([]);
	});
});

describe("account", () => {
	it("refuses a call to the Cloudflare REST API from shipped code", () => {
		expect(
			accountProblems(
				"apps/podbay/workers/x.ts",
				'fetch("https://api.cloudflare.com/client/v4/zones")',
			),
		).toHaveLength(1);
	});

	it("reads a module's code and a package's as shipped code", () => {
		expect(
			accountProblems(
				"modules/mail/worker/x.ts",
				'fetch("https://api.cloudflare.com/client/v4/zones")',
			),
		).toHaveLength(1);
		expect(accountProblems("packages/platform/x.ts", "env.CF_API_TOKEN")).toHaveLength(1);
	});

	it("refuses a credential variable in shipped code and in the Worker configuration", () => {
		expect(accountProblems("apps/podbay/workers/x.ts", "env.CF_API_TOKEN")).toHaveLength(1);
		expect(
			accountProblems("wrangler.jsonc", '"vars": { "CLOUDFLARE_API_TOKEN": "" }'),
		).toHaveLength(1);
	});

	it("does not scan tooling, tests or documents", () => {
		expect(accountProblems("scripts/deploy.ts", "process.env.CLOUDFLARE_API_TOKEN")).toEqual([]);
		expect(accountProblems("docs/x.md", "api.cloudflare.com")).toEqual([]);
	});
});

describe("compat", () => {
	const now = Date.parse("2026-11-17T12:00:00Z");
	const config = (date: string) => `{ "compatibility_date": "${date}" }`;

	it("accepts a recent date", () => {
		expect(compatProblems(config("2026-11-16"), now)).toEqual([]);
		expect(compatProblems(config("2026-10-01"), now)).toEqual([]);
	});

	it("refuses a stale date", () => {
		expect(compatProblems(config("2026-08-01"), now)[0]).toContain(`limit ${MAX_AGE_DAYS}`);
	});

	it("refuses a missing, malformed or future date", () => {
		expect(compatProblems("{}", now)).toHaveLength(1);
		expect(compatProblems(config("2026-13-45"), now)).toHaveLength(1);
		expect(compatProblems(config("2027-01-01"), now)).toHaveLength(1);
	});
});

describe("html", () => {
	it.each([
		["innerHTML", "el.innerHTML = body;"],
		["outerHTML", "el.outerHTML = body;"],
		["insertAdjacentHTML", 'el.insertAdjacentHTML("beforeend", body);'],
		["document.write", "document.write(body);"],
		["dangerouslySetInnerHTML", "<div dangerouslySetInnerHTML={{ __html: body }} />"],
	])("refuses %s in the UI", (name, code) => {
		expect(htmlProblems("apps/podbay/app/components/X.tsx", code)[0]).toContain(name);
	});

	it("lets only the mail frame set srcdoc", () => {
		expect(
			htmlProblems("modules/mail/app/components/EmailIframe.tsx", "iframe.srcdoc = doc;"),
		).toEqual([]);
		expect(
			htmlProblems("apps/podbay/app/components/Other.tsx", "iframe.srcdoc = doc;"),
		).toHaveLength(1);
		expect(
			htmlProblems("apps/podbay/app/components/Other.tsx", "<iframe srcDoc={doc} />"),
		).toHaveLength(1);
	});

	it("ignores comparisons, comments and code outside the UI", () => {
		expect(htmlProblems("apps/podbay/app/x.ts", 'if (el.innerHTML === "") return;')).toEqual([]);
		expect(
			htmlProblems("apps/podbay/app/x.ts", "// never assign el.innerHTML = body here"),
		).toEqual([]);
		expect(htmlProblems("apps/podbay/workers/x.ts", "el.innerHTML = body;")).toEqual([]);
	});
});

describe("dialogs", () => {
	it.each(["confirm", "alert", "prompt"])("refuses the browser's %s in the UI", (name) => {
		expect(
			dialogProblems("apps/podbay/app/components/X.tsx", `if (window.${name}("Sure?")) go();`)[0],
		).toContain(name);
	});

	it("refuses Kumo's older Dialog and accepts LayerDialog", () => {
		const old = 'import { Button, Dialog } from "@cloudflare/kumo";';
		expect(dialogProblems("apps/podbay/app/components/X.tsx", old)).toHaveLength(1);
		expect(
			dialogProblems(
				"apps/podbay/app/components/X.tsx",
				'import { Button, LayerDialog } from "@cloudflare/kumo";',
			),
		).toEqual([]);
	});

	it("ignores comments and code outside the UI", () => {
		expect(dialogProblems("apps/podbay/app/x.ts", "// never call window.confirm() here")).toEqual(
			[],
		);
		expect(dialogProblems("apps/podbay/workers/x.ts", 'window.alert("x");')).toEqual([]);
	});
});

describe("headers", () => {
	it("passes when the file equals the generated content", () => {
		expect(headersProblems(headersFile(), headersFile())).toEqual([]);
	});

	it("fails when the file is missing or was edited by hand", () => {
		expect(headersProblems(null, headersFile())).toHaveLength(1);
		expect(
			headersProblems(headersFile().replace("DENY", "SAMEORIGIN"), headersFile()),
		).toHaveLength(1);
	});

	it("forbids framing, sniffing and referrers, and requires HTTPS", () => {
		for (const headers of [PAGE_HEADERS, API_HEADERS]) {
			expect(headers["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
			expect(headers["X-Frame-Options"]).toBe("DENY");
			expect(headers["X-Content-Type-Options"]).toBe("nosniff");
			expect(headers["Referrer-Policy"]).toBe("no-referrer");
			expect(headers["Strict-Transport-Security"]).toMatch(/^max-age=\d{8,}$/);
			expect(headers["Cross-Origin-Resource-Policy"]).toBe("same-origin");
		}
	});

	it("applies every header to every asset", () => {
		const file = headersFile();
		expect(file).toContain("\n/*\n");
		for (const [name, value] of Object.entries(PAGE_HEADERS)) {
			expect(file).toContain(`  ${name}: ${value}\n`);
		}
	});
});

describe("links in the documents", () => {
	const files = new Set(["docs/status.md", "packages/platform/security-headers.ts"]);
	const exists = (path: string) => files.has(path);

	it("follows a file's move only for an accepted record, which is never edited", () => {
		expect(MOVED["shared/security-headers.ts"]).toBe("packages/platform/security-headers.ts");
		expect(resolvedLink("docs/adr/0005-x.md", "../../shared/security-headers.ts", exists)).toBe(
			"packages/platform/security-headers.ts",
		);
		// Any other document follows the file itself.
		expect(resolvedLink("docs/status.md", "../shared/security-headers.ts", exists)).toBeNull();
		// A record's link to a file that is gone and was not moved still fails.
		expect(resolvedLink("docs/adr/0005-x.md", "../../shared/nothing.ts", exists)).toBeNull();
		expect(resolvedLink("docs/adr/0005-x.md", "../status.md", exists)).toBe("docs/status.md");
	});
});

describe("tables in documents", () => {
	it("finds the row whose cell holds a bare |, in code too", () => {
		const table = "| A | B |\n|---|---|\n| one | two |\n";
		expect(unevenRows(table)).toEqual([]);
		expect(unevenRows(`${table}| a \`|\` b | two |\n`)).toEqual([4]);
		expect(unevenRows(`${table}| a \`\\|\` b | two |\n`)).toEqual([]);
	});

	it("reads each table by its own header and leaves code blocks alone", () => {
		expect(unevenRows("| A |\n|---|\n\n| A | B |\n|---|---|\n| 1 | 2 |\n")).toEqual([]);
		expect(unevenRows("```\n| A |\n| 1 | 2 |\n```\n")).toEqual([]);
	});
});
