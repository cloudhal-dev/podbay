import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hostProblems } from "../../scripts/checks/hosts.ts";
import {
	importProblems,
	importSpecs,
	manifestNameProblems,
	shellImports,
	type World,
} from "../../scripts/checks/imports.ts";
import { checkLicences, licenceAllowed } from "../../scripts/checks/licences.ts";
import { forbiddenWords } from "../../scripts/checks/names.ts";
import { compare } from "../../scripts/checks/ratchets.ts";

/** A repository of four packages, two of them with a dependency, and two modules. */
const WORLD: World = {
	manifest(root) {
		const exports = { "./worker": "", "./app": "", "./shared": "" };
		const manifests: Record<string, NonNullable<ReturnType<World["manifest"]>>> = {
			"packages/platform": {},
			"packages/i18n": {},
			"packages/auth": { dependencies: { hono: "catalog:" } },
			"packages/ui": { dependencies: { react: "catalog:" } },
			"packages/client": {},
			"modules/mail": {
				exports,
				dependencies: { zod: "catalog:", "@cloudflare/kumo": "catalog:" },
			},
			"modules/calendar": { exports },
		};
		return manifests[root] ?? null;
	},
};
const imports = (file: string, spec: string) =>
	importProblems(file, `import { a } from "${spec}";`, WORLD);

describe("what a package or a module may import, from its own path and manifest", () => {
	it("lets a package import its own files, other packages and what it declares, and nothing else", () => {
		const file = "packages/ui/src/x.ts";
		for (const spec of [
			"./y",
			"../index.ts",
			"@podbay/platform/log",
			"react",
			"react/jsx-runtime",
		]) {
			expect(imports(file, spec), spec).toEqual([]);
		}
		for (const spec of [
			"../../platform/log.ts", // another package, by path
			"../../../shared/folders", // product code, by path
			"../../../workers/lib/a",
			"../../../app/lib/a",
			"shared/folders", // product code, by alias
			"~/components/A",
			"zod", // not declared here
			"@podbay/mail/shared", // a module
			"@podbay/nothing",
			"node:fs",
			"cloudflare:workers",
		]) {
			expect(imports(file, spec), spec).not.toEqual([]);
		}
		// A package that declares nothing imports nothing but packages.
		expect(imports("packages/platform/log.ts", "react")).not.toEqual([]);
	});

	it("lets each side of a module import itself and its shared code, packages, and what it declares", () => {
		expect(imports("modules/mail/worker/a.ts", "./b")).toEqual([]);
		expect(imports("modules/mail/worker/routes/a.ts", "../../shared/rules")).toEqual([]);
		expect(imports("modules/mail/app/a.tsx", "../shared/rules")).toEqual([]);
		expect(imports("modules/mail/shared/a.ts", "./b")).toEqual([]);
		expect(imports("modules/mail/worker/a.ts", "zod")).toEqual([]);
		expect(imports("modules/mail/app/a.tsx", "@cloudflare/kumo")).toEqual([]);
		expect(imports("modules/mail/worker/a.ts", "@podbay/i18n/dates")).toEqual([]);
		expect(imports("modules/mail/worker/a.ts", "cloudflare:workers")).toEqual([]);

		// One side never reaches the other, and shared reaches neither.
		expect(imports("modules/mail/worker/a.ts", "../app/screen")).not.toEqual([]);
		expect(imports("modules/mail/app/a.tsx", "../worker/route")).not.toEqual([]);
		expect(imports("modules/mail/shared/a.ts", "../worker/route")).not.toEqual([]);
		expect(imports("modules/mail/shared/a.ts", "../app/screen")).not.toEqual([]);
		// Nor the shell, nor another module, by path; nor a dependency it does not declare.
		expect(imports("modules/mail/app/a.tsx", "../../../app/components/Confirm")).not.toEqual([]);
		expect(imports("modules/mail/worker/a.ts", "../../calendar/worker/x")).not.toEqual([]);
		expect(imports("modules/mail/app/a.tsx", "react-dom")).not.toEqual([]);
		expect(imports("modules/mail/app/a.tsx", "cloudflare:workers")).not.toEqual([]);
		expect(imports("modules/mail/app/a.tsx", "~/i18n")).not.toEqual([]);
	});

	it("lets a module take another only by an entry it exports for its side, and never itself by name", () => {
		expect(imports("modules/calendar/worker/a.ts", "@podbay/mail/worker")).toEqual([]);
		expect(imports("modules/calendar/worker/a.ts", "@podbay/mail/shared")).toEqual([]);
		expect(imports("modules/calendar/app/a.tsx", "@podbay/mail/app")).toEqual([]);
		expect(imports("modules/calendar/app/a.tsx", "@podbay/mail/worker")).not.toEqual([]);
		expect(imports("modules/calendar/shared/a.ts", "@podbay/mail/app")).not.toEqual([]);
		expect(imports("modules/calendar/worker/a.ts", "@podbay/mail/worker/routes")).not.toEqual([]);
		expect(imports("modules/mail/worker/a.ts", "@podbay/mail/shared")).not.toEqual([]);
	});

	it("lets the shell reach a module only by an entry it exports", () => {
		expect(imports("apps/podbay/workers/app.ts", "@podbay/mail/worker")).toEqual([]);
		expect(imports("apps/podbay/app/router.tsx", "@podbay/mail/app")).toEqual([]);
		expect(
			imports("apps/podbay/workers/app.ts", "../../../modules/mail/worker/index.ts"),
		).not.toEqual([]);
		expect(imports("apps/podbay/app/router.tsx", "@podbay/mail/app/routes/inbox")).not.toEqual([]);
	});

	it("holds the shell to its own side of a module: the Worker, the app and their shared code", () => {
		expect(imports("apps/podbay/workers/app.ts", "@podbay/mail/shared")).toEqual([]);
		expect(imports("apps/podbay/app/router.tsx", "@podbay/mail/shared")).toEqual([]);
		expect(imports("apps/podbay/shared/x.ts", "@podbay/mail/shared")).toEqual([]);
		expect(imports("apps/podbay/app/router.tsx", "@podbay/mail/worker")).not.toEqual([]);
		expect(imports("apps/podbay/workers/app.ts", "@podbay/mail/app")).not.toEqual([]);
		expect(imports("apps/podbay/shared/x.ts", "@podbay/mail/worker")).not.toEqual([]);
		expect(imports("apps/podbay/shared/x.ts", "@podbay/mail/app")).not.toEqual([]);
	});

	it("refuses a path into a module however it is written, and one that climbs out of a name", () => {
		expect(imports("apps/podbay/workers/app.ts", "modules/mail/worker/routes/x")).not.toEqual([]);
		expect(imports("apps/podbay/app/router.tsx", "~/../modules/mail/app/x")).not.toEqual([]);
		expect(imports("apps/podbay/app/router.tsx", "shared/../modules/mail/shared/x")).not.toEqual(
			[],
		);
		expect(imports("packages/ui/src/x.ts", "@podbay/ui/../../workers/lib/a")).not.toEqual([]);
		expect(imports("modules/mail/worker/a.ts", "@podbay/i18n/../../app/x")).not.toEqual([]);
	});

	it("refuses in shipped code an import() whose argument is not one plain string", () => {
		const dynamic = (file: string, call: string) =>
			importProblems(file, `const m = await ${call};`, WORLD);
		const where = "modules/mail";
		for (const [file, call] of [
			["apps/podbay/workers/app.ts", `import(\`../${where}/worker/x\`)`],
			["modules/mail/worker/a.ts", `import(\`../../../workers/lib/\${name}\`)`],
			["apps/podbay/app/router.tsx", "import(path)"],
			["packages/ui/src/x.ts", 'import("./a" + b)'],
		] as const) {
			expect(dynamic(file, call), call).not.toEqual([]);
		}
		expect(dynamic("apps/podbay/app/router.tsx", 'import("@podbay/mail/app")')).toEqual([]);
		expect(dynamic("modules/mail/app/a.tsx", "import('./b')")).toEqual([]);
	});

	it("reads every rule where a miss is the danger from the whole text, whatever came before", () => {
		const shell = (file: string, ...lines: string[]) =>
			importProblems(file, lines.join("\n"), WORLD);
		// A string holding "/*" or " //" must not hide what follows it.
		for (const tail of [
			'const m = await import("../../../modules/mail/worker/x");',
			'export * from "../../../modules/mail/worker/x";',
			`const n = await import(\`../../../modules/mail/worker/\${name}\`);`,
		]) {
			expect(
				shell("apps/podbay/workers/index.ts", 'app.use("/api/*", guard);', tail),
				tail,
			).not.toEqual([]);
		}
		expect(
			shell(
				"apps/podbay/app/routes.tsx",
				'const glob = "routes/*";',
				'const A = lazy(() => import("@podbay/mail/worker"));',
			),
		).not.toEqual([]);
		expect(
			shell(
				"apps/podbay/workers/x.ts",
				'const u = "a //b"; const m = await import("../../../modules/mail/worker/x");',
			),
		).not.toEqual([]);
		// A name that is not ASCII, and a statement that does not start its line.
		expect(
			shell("apps/podbay/workers/x.ts", 'import é from "../../../modules/mail/worker/x";'),
		).not.toEqual([]);
		expect(
			shell("modules/mail/worker/a.ts", 'const a = 1; import { b } from "react-dom";'),
		).not.toEqual([]);
		expect(shell("modules/mail/worker/a.ts", 'import é from "react-dom";')).not.toEqual([]);
		// Read from the whole text, an import() in a comment counts too: a false alarm costs a line.
		expect(shell("apps/podbay/app/x.ts", "// import(name) is refused", "export {};")).not.toEqual(
			[],
		);
	});

	it("reads imports from statements only, over lines, and never from a string", () => {
		const source = [
			'import type { A } from "type-only";',
			"import {",
			"\tb,",
			"\tc,",
			'} from "over-lines";',
			'import d, { e } from "default-and-named";',
			'import * as f from "namespace";',
			'export * from "./again";',
			'export { g } from "./named-again";',
			'import "./effect";',
			'const h = await import("./later");',
			'const prompt = `Say where it is from "not an import" and import "nor this".`;',
			'const note = "export a from \\"nor this\\"";',
		].join("\n");
		expect(importSpecs(source)).toEqual([
			"type-only",
			"over-lines",
			"default-and-named",
			"namespace",
			"./again",
			"./named-again",
			"./effect",
			"./later",
		]);
	});

	it("names every package and module after its folder", () => {
		expect(
			manifestNameProblems([
				["packages/platform", "@podbay/platform"],
				["modules/mail", "@podbay/mail"],
			]),
		).toEqual([]);
		expect(manifestNameProblems([["packages/ui", "@podbay/platform"]])).toHaveLength(1);
		expect(manifestNameProblems([["modules/mail", "mail"]])).toHaveLength(1);
		expect(manifestNameProblems([["modules/mail", undefined]])).toHaveLength(1);
	});

	it("has a module's screens take their words from the module's own catalogs, not the runtime", () => {
		expect(imports("modules/mail/app/components/A.tsx", "@podbay/i18n")).not.toEqual([]);
		expect(imports("modules/mail/app/i18n/index.ts", "@podbay/i18n")).toEqual([]);
		expect(imports("modules/mail/app/components/A.tsx", "../i18n/index")).toEqual([]);
		expect(imports("modules/mail/app/components/A.tsx", "@podbay/i18n/rich")).toEqual([]);
		// And never the shell's words, by its alias or by a path.
		expect(imports("modules/mail/app/components/A.tsx", "~/i18n")).not.toEqual([]);
		expect(imports("modules/mail/app/components/A.tsx", "../../../../app/i18n/index")).not.toEqual(
			[],
		);
	});

	it("keeps the design components out of the Worker, by the package's name and by a path into it", () => {
		expect(imports("apps/podbay/workers/routes/a.ts", "@podbay/ui/confirm")).not.toEqual([]);
		expect(imports("apps/podbay/workers/routes/a.ts", "../../packages/ui/Confirm")).not.toEqual([]);
		expect(imports("modules/mail/worker/a.ts", "@podbay/ui/icon-button")).not.toEqual([]);
		expect(imports("modules/mail/shared/a.ts", "@podbay/ui/confirm")).not.toEqual([]);
		// The app's requests are the app's too.
		expect(imports("apps/podbay/workers/routes/a.ts", "@podbay/client/requests")).not.toEqual([]);
		expect(imports("apps/podbay/app/lib/a.ts", "@podbay/client/requests")).toEqual([]);
		// The app takes them; and a file of the package is UI code, which takes no Worker code.
		expect(imports("apps/podbay/app/lib/a.ts", "@podbay/ui/confirm")).toEqual([]);
		expect(imports("packages/ui/Confirm.tsx", "@podbay/auth/store")).not.toEqual([]);
		expect(imports("packages/ui/Confirm.tsx", "react")).toEqual([]);
	});

	it("keeps sign-in and access out of the UI, by the package's name and by a path into it", () => {
		expect(imports("apps/podbay/app/lib/a.ts", "@podbay/auth/options")).not.toEqual([]);
		expect(imports("apps/podbay/app/lib/a.ts", "../../packages/auth/store")).not.toEqual([]);
		expect(imports("modules/mail/app/a.tsx", "@podbay/auth/middleware")).not.toEqual([]);
		// The Worker's side takes it; the UI takes the packages that are not the Worker's alone.
		expect(imports("apps/podbay/workers/routes/a.ts", "@podbay/auth/store")).toEqual([]);
		expect(imports("apps/podbay/app/lib/a.ts", "@podbay/i18n/dates")).toEqual([]);
	});

	it("lets a module take sign-in and access only by the package's name, and never the shell by path", () => {
		// Sign-in and access are the package `@podbay/auth` (ADR-0018, step 2.5): taken by its name.
		expect(imports("modules/mail/worker/routes/a.ts", "@podbay/auth/middleware")).toEqual([]);
		expect(imports("modules/mail/worker/a.ts", "@podbay/auth/store")).toEqual([]);
		// By path, into the package or into the shell, from any side: refused, with no debt let through.
		for (const spec of [
			"../../../../packages/auth/middleware",
			"../../../../apps/podbay/workers/auth/middleware",
			"../../../../apps/podbay/workers/lib/audit",
			"../../../../apps/podbay/workers/routes/account",
		]) {
			expect(imports("modules/mail/worker/routes/a.ts", spec), spec).not.toEqual([]);
		}
		expect(imports("modules/mail/app/a.tsx", "../../../workers/auth/middleware")).not.toEqual([]);
		// The package imports no module, not even the side that mounts behind its guard.
		expect(imports("packages/auth/middleware.ts", "@podbay/mail/worker")).not.toEqual([]);
		expect(imports("packages/auth/middleware.ts", "@podbay/mail/shared")).not.toEqual([]);
		expect(imports("packages/auth/middleware.ts", "../../workers/types")).not.toEqual([]);
		expect(imports("packages/auth/middleware.ts", "hono/factory")).toEqual([]);
		// What the ratchet counts as `authDebt`: a module's files that reach the shell's Worker by path.
		const files: [string, string][] = [
			[
				"modules/mail/worker/a.ts",
				'import { a } from "../../../apps/podbay/workers/lib/audit";\nimport { b } from "../../../apps/podbay/workers/lib/audit.ts";',
			],
			[
				"modules/mail/worker/routes/b.ts",
				'import { a } from "../../../../apps/podbay/workers/lib/audit";',
			],
			["modules/mail/worker/c.ts", 'import { g } from "@podbay/auth/middleware";'],
			["apps/podbay/workers/app.ts", 'import { a } from "./lib/audit";'],
		];
		expect(Object.fromEntries(shellImports(files))).toEqual({
			"apps/podbay/workers/lib/audit.ts": 2,
		});
	});
});

describe("licences", () => {
	it.each(["MIT", "Apache-2.0", "(MIT OR GPL-3.0)", "MIT AND ISC", "BSD-3-Clause", "MPL-2.0"])(
		"allows %s",
		(licence) => {
			expect(licenceAllowed(licence, "some-package")).toBe(true);
		},
	);

	it.each([
		"AGPL-3.0",
		"AGPL-3.0-only",
		"GPL-2.0",
		"GPL-3.0-or-later",
		"SSPL-1.0",
		"MIT AND GPL-3.0",
		"UNLICENSED",
		"Unknown",
		"SEE LICENSE IN LICENSE",
	])("rejects %s", (licence) => {
		expect(licenceAllowed(licence, "some-package")).toBe(false);
	});

	it("accepts LGPL only for the named native tooling", () => {
		expect(licenceAllowed("LGPL-3.0-or-later", "@img/sharp-libvips-darwin-arm64")).toBe(true);
		expect(licenceAllowed("LGPL-3.0-or-later", "some-library")).toBe(false);
	});

	it("names the offending package", () => {
		expect(checkLicences({ "AGPL-3.0": [{ name: "bad-pkg" }], MIT: [{ name: "ok" }] })).toEqual([
			'bad-pkg: licence "AGPL-3.0" is not on the allow-list',
		]);
	});
});

describe("names", () => {
	const digest = (word: string) => createHash("sha256").update(word).digest("hex");

	it("finds a listed name in any casing, inside prose or code", () => {
		const digests = new Set([digest("otherproduct")]);
		expect(forbiddenWords("Inspired by OtherProduct, of course.", digests)).toEqual([
			"otherproduct",
		]);
		expect(forbiddenWords('import x from "@otherproduct/sdk";', digests)).toEqual(["otherproduct"]);
	});

	it("does not flag ordinary text", () => {
		expect(
			forbiddenWords("Podbay is an original work.", new Set([digest("otherproduct")])),
		).toEqual([]);
	});
});

describe("imports", () => {
	it("rejects a Node-only import in Worker code", () => {
		expect(
			importProblems("apps/podbay/workers/lib/x.ts", 'import { readFileSync } from "node:fs";'),
		).toHaveLength(1);
	});

	it("rejects the UI importing the Worker and the Worker importing the UI", () => {
		expect(
			importProblems("apps/podbay/app/x.tsx", 'import { a } from "../workers/lib/a";'),
		).toHaveLength(1);
		expect(
			importProblems("apps/podbay/workers/x.ts", 'import { a } from "~/components/A";'),
		).toHaveLength(1);
	});

	it("rejects shipped code importing tests or tooling", () => {
		expect(
			importProblems("apps/podbay/workers/x.ts", 'import { a } from "../test/helpers";'),
		).toHaveLength(1);
	});

	it("lets only the app's entry for words take them from the runtime", () => {
		const screen = "apps/podbay/app/components/A.tsx";
		expect(importProblems(screen, 'import { t } from "@podbay/i18n";')).toHaveLength(1);
		expect(
			importProblems(screen, 'import { t } from "../../packages/i18n/index.ts";'),
		).toHaveLength(1);
		expect(importProblems(screen, 'import { t } from "~/i18n";')).toEqual([]);
		expect(importProblems(screen, 'import { formatListDate } from "@podbay/i18n/dates";')).toEqual(
			[],
		);
		expect(
			importProblems("apps/podbay/app/i18n/index.ts", 'import { addCatalog } from "@podbay/i18n";'),
		).toEqual([]);
	});

	it("accepts shared code and package imports", () => {
		expect(
			importProblems(
				"apps/podbay/app/x.tsx",
				'import { Folders } from "shared/folders";\nimport { z } from "zod";',
			),
		).toEqual([]);
		expect(
			importProblems(
				"apps/podbay/workers/x.ts",
				'import { Folders } from "../shared/folders";\nawait import("postal-mime");',
			),
		).toEqual([]);
	});
});

describe("ratchets", () => {
	const base = { lintWarnings: 10, consoleCalls: 5, oversizedFiles: { "a.ts": 900 }, authDebt: 0 };

	it("passes when nothing moved", () => {
		expect(compare(base, base)).toEqual([]);
	});

	it("fails when a number grows", () => {
		expect(compare(base, { ...base, lintWarnings: 11 })).toHaveLength(1);
		expect(compare(base, { ...base, consoleCalls: 6 })).toHaveLength(1);
		// A module that reaches the shell's Worker code by path again.
		expect(compare(base, { ...base, authDebt: 1 })).toHaveLength(1);
	});

	it("asks for a lower baseline when a number shrinks", () => {
		expect(compare(base, { ...base, lintWarnings: 9 })[0]).toContain("lower the baseline");
		expect(compare({ ...base, authDebt: 1 }, base)[0]).toContain("lower the baseline");
	});

	it("fails on a new oversized file and on a listed one that grew", () => {
		expect(compare(base, { ...base, oversizedFiles: { "a.ts": 900, "b.ts": 801 } })).toHaveLength(
			1,
		);
		expect(compare(base, { ...base, oversizedFiles: { "a.ts": 901 } })).toHaveLength(1);
	});

	it("asks to drop a file that is no longer oversized", () => {
		expect(compare(base, { ...base, oversizedFiles: {} })[0]).toContain("no longer oversized");
	});
});

describe("hosts", () => {
	it("rejects a cloudhal.com host in a deployment configuration", () => {
		const config = '{ "routes": [{ "pattern": "podbay.cloudhal.com", "custom_domain": true }] }';
		expect(hostProblems("wrangler.jsonc", config)).toEqual([
			"wrangler.jsonc: names podbay.cloudhal.com; nothing runs under cloudhal.com (ADR-0003)",
		]);
		expect(hostProblems("wrangler.production.jsonc", '"pattern": "cloudhal.com/*"')).toHaveLength(
			1,
		);
	});

	it("rejects one in the configuration of a package", () => {
		expect(
			hostProblems("apps/docs/wrangler.jsonc", '"pattern": "podbay.cloudhal.com"'),
		).toHaveLength(1);
	});

	it("rejects one in a workflow", () => {
		expect(
			hostProblems(".github/workflows/deploy.yml", "url: https://Mail.CloudHal.com"),
		).toHaveLength(1);
	});

	it("accepts cloudhal.dev and look-alike hosts", () => {
		const config =
			'"pattern": "podbay.cloudhal.dev", "other": "notcloudhal.com", "x": "cloudhal.com.example.org"';
		expect(hostProblems("wrangler.jsonc", config)).toEqual([]);
	});

	it("does not scan documents or contact addresses", () => {
		expect(hostProblems("SECURITY.md", "email security@cloudhal.com")).toEqual([]);
		expect(hostProblems("docs/adr/0003.md", "nothing runs under cloudhal.com")).toEqual([]);
	});
});
