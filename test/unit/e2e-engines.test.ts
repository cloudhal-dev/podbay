// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the browser tests about the content policy and the mail frame run in a second engine
 * (issue #42). A run is in one engine; without PODBAY_E2E_ENGINE it is Chrome's, as before. CI
 * runs the second engines as a job of their own, which installs the build the pinned Playwright
 * ships. A spec that drives Chrome through its DevTools Protocol is never run elsewhere, and
 * says so in its own `test.skip`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	BROWSER_OWN,
	engineOf,
	NOT_IN_SECOND_ENGINE,
	SECOND_ENGINE_SPECS,
	SECOND_ENGINES,
} from "../../apps/podbay/test/e2e/engines.ts";
import { workflowProblems } from "../../scripts/checks/workflows.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const specs = readdirSync(new URL("../../apps/podbay/test/e2e/", import.meta.url)).filter((name) =>
	name.endsWith(".spec.ts"),
);
const workflow = read(".github/workflows/checks.yml");

/** A job of the checks workflow: from its key to the next job or the end of the file. */
const jobOf = (name: string) => {
	const start = workflow.indexOf(`\n  ${name}:\n`);
	expect(start, name).toBeGreaterThan(0);
	const next = workflow.slice(start + 1).search(/\n {2}[a-z-]+:\n/);
	return workflow.slice(start, next === -1 ? undefined : start + 1 + next);
};

describe("the engine of a run", () => {
	it("is Chrome unless a second engine is named, and nothing else is taken", () => {
		expect(engineOf(undefined)).toBe("chrome");
		expect(engineOf("")).toBe("chrome");
		expect(engineOf("chrome")).toBe("chrome");
		expect(engineOf("firefox")).toBe("firefox");
		expect(engineOf("webkit")).toBe("webkit");
		for (const other of ["chromium", "Firefox", "safari", "edge", "firefox "]) {
			expect(() => engineOf(other), other).toThrow(/PODBAY_E2E_ENGINE/);
		}
	});

	it("is chosen in the config, and only Chrome runs every spec", () => {
		const config = read("apps/podbay/test/e2e/playwright.config.ts");
		expect(config).toContain("engineOf(process.env.PODBAY_E2E_ENGINE)");
		expect(config).toContain('testMatch: "*.spec.ts"');
		expect(config).toContain("testMatch: Object.keys(SECOND_ENGINE_SPECS)");
		expect(config).not.toMatch(/\n\ttestMatch:/);
	});
});

describe("the specs of the second engine", () => {
	it("are the policy and the mail frame, each a spec that exists", () => {
		expect(Object.keys(SECOND_ENGINE_SPECS).sort()).toEqual([
			"hostile-mail.spec.ts",
			"mail-frame.spec.ts",
			"policy.spec.ts",
		]);
		for (const name of [...Object.keys(SECOND_ENGINE_SPECS), ...Object.keys(NOT_IN_SECOND_ENGINE)])
			expect(specs, name).toContain(name);
		for (const name of Object.keys(NOT_IN_SECOND_ENGINE))
			expect(Object.keys(SECOND_ENGINE_SPECS)).not.toContain(name);
	});

	it("use nothing that only Chrome has", () => {
		for (const name of Object.keys(SECOND_ENGINE_SPECS)) {
			expect(read(`apps/podbay/test/e2e/${name}`), name).not.toMatch(
				/newCDPSession|chromium\b|channel/,
			);
		}
	});

	it("a spec that drives Chrome's DevTools Protocol is not one of them, and skips itself elsewhere with its reason", () => {
		const usesCdp = specs.filter((name) =>
			read(`apps/podbay/test/e2e/${name}`).includes("newCDPSession"),
		);
		expect(usesCdp.sort()).toEqual(["sign-in.spec.ts", "swipe.spec.ts"]);
		for (const name of usesCdp) {
			expect(Object.keys(NOT_IN_SECOND_ENGINE), name).toContain(name);
			expect(read(`apps/podbay/test/e2e/${name}`), name).toMatch(
				/test\.skip\(\s*(?:\(\{ browserName \}\) => )?browserName !== "chromium",\s*"[^"]*DevTools Protocol[^"]*",?\s*\)/,
			);
		}
	});
});

describe("the hosts a browser calls for itself", () => {
	/** Every name with a dot in it a text holds, in lower case: hosts, addresses and more. */
	const namesIn = (text: string) =>
		[...text.matchAll(/(?<![\w.-])((?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*)(?![\w-])/gi)].map((m) =>
			(m[1] ?? "").toLowerCase(),
		);
	const ignored = Object.values(BROWSER_OWN).filter((one): one is RegExp => one !== null);
	const files = readdirSync(new URL("../../apps/podbay/test/e2e/", import.meta.url)).filter(
		(name) => name.endsWith(".ts") && name !== "engines.ts",
	);

	it("are each engine's own: Google's for Chromium, Mozilla's for Firefox, none known for WebKit", () => {
		expect(BROWSER_OWN.chromium?.test("update.googleapis.com")).toBe(true);
		expect(BROWSER_OWN.chromium?.test("firefox.settings.services.mozilla.com")).toBe(false);
		expect(BROWSER_OWN.firefox?.test("firefox.settings.services.mozilla.com")).toBe(true);
		expect(BROWSER_OWN.firefox?.test("www.gstatic.com")).toBe(false);
		expect(BROWSER_OWN.webkit).toBeNull();
		for (const one of ignored) {
			expect(one.test("canary.test")).toBe(false);
			expect(one.test("evilgoogle.com")).toBe(false);
		}
	});

	it("are named by no test file, so leaving them out hides nothing a test asks of a message", () => {
		const named = files.flatMap((name) =>
			namesIn(read(`apps/podbay/test/e2e/${name}`)).map((host) => `${name}: ${host}`),
		);
		// The reader finds the hosts the tests do name.
		expect(named).toContain("hostile-mail.spec.ts: canary.test");
		expect(named.some((one) => one.endsWith("images.test"))).toBe(true);
		const found = named.filter((one) => ignored.some((own) => own.test(one.split(": ")[1] ?? "")));
		expect(found).toEqual([]);
		// And it would see one if a test named it.
		expect(namesIn('<img src="https://www.google.com/x.png">')).toContain("www.google.com");
	});

	it("are left out only of what reached the proxy, for the run's own engine", () => {
		const fixtures = read("apps/podbay/test/e2e/fixtures.ts");
		expect(fixtures).toContain("const own = BROWSER_OWN[browserName];");
		const contacted = fixtures.slice(fixtures.indexOf("async contacted()"));
		const body = contacted.slice(0, contacted.indexOf("\n\t\t\t},\n"));
		expect(body.match(/own\.test/g)).toHaveLength(1);
		expect(body).toMatch(
			/viaProxy = \([\s\S]*\)\.filter\(\s*\(host\) => own === null \|\| !own\.test\(host\)/,
		);
		expect(body).toMatch(
			/return \[\.\.\.new Set\(\[\.\.\.viaProxy, \.\.\.answered\]\)\]\.sort\(\);/,
		);
	});
});

describe("the job of the second engines", () => {
	const job = jobOf("engines");

	it("runs each engine, Firefox and WebKit, apart and to the end", () => {
		expect(SECOND_ENGINES).toEqual(["firefox", "webkit"]);
		expect(job).toContain("\n        engine: [firefox, webkit]\n");
		expect(job).toContain("\n      fail-fast: false\n");
		expect(job).toContain(`\n      PODBAY_E2E_ENGINE: $\{{ matrix.engine }}\n`);
	});

	it("installs the engine the pinned Playwright ships, then runs the tests", () => {
		const install = job.indexOf(
			'\n      - run: pnpm exec playwright install --with-deps "$PODBAY_E2E_ENGINE"\n',
		);
		const run = job.indexOf("\n      - run: pnpm e2e\n");
		expect(job.indexOf("\n      - run: pnpm install --frozen-lockfile\n")).toBeLessThan(install);
		expect(install).toBeGreaterThan(0);
		expect(run).toBeGreaterThan(install);
		expect(read("pnpm-workspace.yaml")).toMatch(/\n {2}"@playwright\/test": \d+\.\d+\.\d+\n/);
	});

	it("is not the required browser check: its name is its own", () => {
		expect(jobOf("e2e")).toContain("\n    name: pnpm e2e (browser)\n");
		expect(job).toContain(`\n    name: pnpm e2e ($\{{ matrix.engine }})\n`);
		const ruleset = read(".github/rulesets/main.json");
		expect(ruleset).not.toMatch(/pnpm e2e \((firefox|webkit)\)/);
	});

	it("keeps a failed run's traces as the Chrome job does, and passes the workflow lint", () => {
		const step = job.slice(job.indexOf("- if: failure()"));
		expect(step).toMatch(/\n {8}uses: actions\/upload-artifact@[0-9a-f]{40} # v\d+\.\d+\.\d+\n/);
		expect(step).toMatch(/\n {10}path: test-results\/\n/);
		expect(Number(step.match(/\n {10}retention-days: (\d+)\n/)?.[1])).toBeLessThanOrEqual(7);
		expect(workflowProblems(".github/workflows/checks.yml", workflow)).toEqual([]);
	});
});
