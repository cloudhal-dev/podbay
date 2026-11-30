// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: a browser test file never reads the run's own files itself (#63). The run's account,
 * its shared session and its state directory are in `.e2e/`, and the shared fixture
 * (`apps/podbay/test/e2e/fixtures.ts`) reads them and makes the requests that carry them. A test file that
 * read one itself and sent what it holds to the server would raise the same code scanning alert
 * again, to be judged and dismissed once more; so a test file takes them from the fixture.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const e2e = new URL("../../apps/podbay/test/e2e/", import.meta.url);
const specs = readdirSync(e2e)
	.filter((name) => name.endsWith(".spec.ts"))
	.sort();

/** The run's directory, written as a path or as a name in a list of path parts. */
const RUN_DIR = /\.e2e(?:[/\\"'`]|$)/m;
/** The files the run keeps there for the tests. */
const RUN_FILE = /\b(?:account|session|secrets)\.json\b|\bproxy-(?:key|cert)\.pem\b/;

/** Each line of a file that breaks the rule, as `name:line: text`. */
function offences(name: string, text: string): string[] {
	return text
		.split("\n")
		.map((line, index) => ({ line, at: index + 1 }))
		.filter(({ line }) => RUN_DIR.test(line) || RUN_FILE.test(line))
		.map(({ line, at }) => `${name}:${at}: ${line.trim()}`);
}

describe("the browser test files and the run's own files", () => {
	it("finds the browser test files", () => {
		expect(specs.length).toBeGreaterThan(10);
	});

	it("no browser test file names the run's directory or reads one of its files", () => {
		const found = specs.flatMap((name) => offences(name, readFileSync(new URL(name, e2e), "utf8")));
		expect(
			found,
			"take the account, the session and the state from apps/podbay/test/e2e/fixtures.ts",
		).toEqual([]);
	});

	it("the rule sees each way the old read was written", () => {
		// The three forms the test files used before #63, and the state directory.
		expect(
			offences(
				"old.spec.ts",
				[
					'readFileSync(new URL("../../.e2e/account.json", import.meta.url), "utf8")',
					'const session = fileURLToPath(new URL("../../.e2e/session.json", import.meta.url));',
					'"--persist-to", ".e2e/state",',
					'JSON.parse(readFileSync(join(root, "run", "session.json"), "utf8"))',
				].join("\n"),
			),
		).toHaveLength(4);
		// A download the browser saved is read, as the attachment tests do.
		expect(
			offences("download.spec.ts", "expect(readFileSync(await download.path(), 'utf8'))"),
		).toEqual([]);
	});

	it("the shared fixture is where the run's files are read", () => {
		const fixture = readFileSync(new URL("fixtures.ts", e2e), "utf8");
		expect(fixture).toMatch(/run\("account\.json"\)/);
		expect(fixture).toMatch(/run\("session\.json"\)/);
		expect(fixture).toMatch(/export function runAccount\(/);
		expect(fixture).toMatch(/export async function asOwner\(/);
	});
});
