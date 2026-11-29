/**
 * `pnpm static [name]` means what AGENTS.md says: with a name, that one check; without one, every
 * check, the auth tables' among them (#165). pnpm appends the name to the end of the script, so
 * the script must be the static checks' own command and nothing after it.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const scripts = (
	JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }
).scripts;

/** The names the program offers, from its answer to a name it does not know. */
function offered(): string[] {
	const run = spawnSync(process.execPath, ["scripts/check-static.ts", "no-such-check"], {
		encoding: "utf8",
	});
	expect(run.status).toBe(2);
	const match = /choose from: (.*)\n/.exec(run.stderr);
	return (match?.[1] ?? "").split(",").map((name) => name.trim());
}

/** The checks `pnpm static <args>` runs: pnpm runs the script in a shell with the arguments after it. */
function ran(args: string): string[] {
	const run = spawnSync("sh", ["-c", `${scripts.static} ${args}`], { encoding: "utf8" });
	return run.stdout.split("\n").flatMap((line) => /^[✓✗] (\S+) \(\d+ ms\)$/.exec(line)?.[1] ?? []);
}

/** The names AGENTS.md lists after `pnpm static [name]`, its comment and the lines that go on with it. */
function listed(): string[] {
	const lines = readFileSync("AGENTS.md", "utf8").split("\n");
	const start = lines.findIndex((line) => /^pnpm static \[name\]\s+# one static check:/.test(line));
	expect(start).toBeGreaterThan(-1);
	let text = (lines[start] ?? "").replace(/^.*# one static check:/, "");
	for (const line of lines.slice(start + 1)) {
		const more = /^\s+#\s+(.*)$/.exec(line);
		if (more === null) break;
		text += ` ${more[1]}`;
	}
	return text
		.split(",")
		.map((name) => name.trim())
		.filter((name) => name !== "");
}

describe("pnpm static", () => {
	it("is the static checks' command alone, so the name pnpm appends reaches it", () => {
		expect(scripts.static).toBe("node scripts/check-static.ts");
	});

	it("runs the one check named, as pnpm runs it", () => {
		expect(ran("names")).toEqual(["names"]);
	});

	it("with no name runs every check, and the auth tables' check is one of them", () => {
		// Which checks run is asserted, not whether they pass: that is `pnpm static`'s own job.
		expect(offered()).toContain("auth-ddl");
		expect(ran("")).toEqual(offered());
	});

	it("is run by pnpm check, which is what CI runs", () => {
		expect(scripts.check?.split(" && ")).toContain("pnpm static");
		expect(readFileSync(".github/workflows/checks.yml", "utf8")).toMatch(/^\s+- run: pnpm check$/m);
	});

	it("names in AGENTS.md exactly the checks the program offers, in its order", () => {
		expect(listed()).toEqual(offered());
	});
});
