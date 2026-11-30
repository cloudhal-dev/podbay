// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the workflow lint (`pnpm static workflows`, S16). A workflow that runs a pull
 * request's work with the repository's token, writes, uses an unpinned action or a secret,
 * names a self-hosted runner, writes an expression into a command or keeps the checkout's
 * credentials is refused; the workflows of this repository pass.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TOKEN_READERS, WRITES, workflowProblems } from "../../scripts/checks/workflows.ts";

const FILE = ".github/workflows/x.yml";
const PIN = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1";

/** A workflow that passes, with one job whose steps are `steps`. */
const workflow = (steps: string, head = "permissions:\n  contents: read\n", job = "") =>
	`name: X\non:\n  pull_request:\n${head}jobs:\n  one:\n    runs-on: ubuntu-latest\n${job}    steps:\n${steps}`;
const checkout = `      - uses: ${PIN}\n        with:\n          persist-credentials: false\n`;
const problems = (text: string) => workflowProblems(FILE, text);

describe("the workflow lint", () => {
	it("passes a workflow that keeps every rule", () => {
		expect(
			problems(
				workflow(
					`${checkout}      - run: node scripts/commits.ts "$BASE"\n        env:\n          BASE: \${{ github.event.pull_request.base.sha }}\n      - run: |\n          pnpm install\n          pnpm check\n`,
				),
			),
		).toEqual([]);
	});

	it.each([
		[
			"pull_request_target",
			workflow(checkout).replace("  pull_request:\n", "  pull_request_target:\n"),
		],
		["workflow_run", workflow(checkout).replace("  pull_request:\n", "  workflow_run:\n")],
		["no permissions block", workflow(checkout, "")],
		["a permission that writes", workflow(checkout, "permissions:\n  contents: write\n")],
		["write-all", workflow(checkout, "permissions: write-all\n")],
		[
			"a job that writes",
			workflow(checkout, undefined, "    permissions:\n      pull-requests: write\n"),
		],
		["an action by tag", workflow("      - uses: actions/checkout@v7\n")],
		["an action by branch", workflow("      - uses: someone/action@main\n")],
		[
			"a commit id without its tag",
			workflow("      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1\n"),
		],
		["a short commit id", workflow("      - uses: actions/setup-node@949feb2 # v7.1.0\n")],
		["a Docker image", workflow("      - uses: docker://alpine:3\n")],
		["a self-hosted runner", workflow(checkout).replace("ubuntu-latest", "self-hosted")],
		["a list of labels", workflow(checkout).replace("ubuntu-latest", "[self-hosted, linux]")],
		[
			"a runner from an expression",
			workflow(checkout).replace("ubuntu-latest", `\${{ matrix.os }}`),
		],
		[
			"a secret",
			workflow(
				`${checkout}      - run: echo "$T"\n        env:\n          T: \${{ secrets.TOKEN }}\n`,
			),
		],
		[
			"an expression in a command",
			workflow(`${checkout}      - run: echo \${{ github.event.pull_request.title }}\n`),
		],
		[
			"an expression in a script",
			workflow(
				`${checkout}      - run: |\n          echo start\n          echo \${{ github.head_ref }}\n`,
			),
		],
		[
			"a checkout that keeps its credentials",
			workflow(`      - uses: ${PIN}\n        with:\n          fetch-depth: 0\n`),
		],
		["a checkout with no settings", workflow(`      - uses: ${PIN}\n`)],
		["a flow mapping", workflow(checkout, "permissions: { contents: read }\n")],
	])("refuses %s", (_what, text) => {
		expect(problems(text).length, text).toBeGreaterThan(0);
	});

	it("reads a comment as a comment", () => {
		expect(
			problems(
				workflow(`      # Never pull_request_target, never a secret, never write.\n${checkout}`),
			),
		).toEqual([]);
	});

	// The second audit (#76): each of these is valid YAML that GitHub runs.
	it.each([
		["A: a quoted key", workflow(checkout, undefined, '    "runs-on": self-hosted\n')],
		[
			"A: a quoted key in a list item",
			workflow(`${checkout}      - 'uses': someone/action@main\n`),
		],
		[
			"A: a space before the colon",
			workflow(`${checkout}      - run : echo \${{ github.event.pull_request.title }}\n`),
		],
		[
			"B: a permission that writes, with a comment",
			workflow(checkout, "permissions:\n  contents: write # for the release\n"),
		],
		[
			"B: a permission that writes, quoted",
			workflow(checkout, 'permissions:\n  id-token: "write"\n'),
		],
		[
			"C: a secret by its name in brackets",
			workflow(
				`${checkout}      - run: echo "$T"\n        env:\n          T: \${{ secrets['NAME'] }}\n`,
			),
		],
		[
			"C: every secret at once",
			workflow(
				`${checkout}      - run: echo "$T"\n        env:\n          T: \${{ toJSON(secrets) }}\n`,
			),
		],
		[
			"C: a secret inside a script",
			workflow(`${checkout}      - run: |\n          echo \${{ secrets.TOKEN }}\n`),
		],
		[
			"D: a command that goes on to the next line",
			workflow(
				`${checkout}      - run: echo building\n          \${{ github.event.pull_request.title }}\n`,
			),
		],
		[
			"D: a quoted value that goes on",
			workflow(`${checkout}      - run: "echo building\n          more"\n`),
		],
		[
			"E: an action of a path of the repository",
			workflow(`${checkout}      - uses: ./.github/actions/x\n`),
		],
		[
			"E: a container",
			workflow(checkout, undefined, "    runs-on: ubuntu-latest\n    container: node:24\n"),
		],
		[
			"E: services",
			workflow(
				checkout,
				undefined,
				"    runs-on: ubuntu-latest\n    services:\n      db:\n        image: postgres\n",
			),
		],
		[
			"a runner GitHub hosts but this repository does not use",
			workflow(checkout).replace("ubuntu-latest", "ubuntu-anything"),
		],
		["an anchor", workflow(checkout, "permissions: &read\n  contents: read\n")],
		["an alias", workflow(`${checkout}      - with: *defaults\n`)],
		["a tab", workflow(checkout).replace("    runs-on", "\truns-on")],
	])("refuses %s", (_what, text) => {
		expect(problems(text).length, text).toBeGreaterThan(0);
	});

	it.each([
		["F: && in a command", workflow(`${checkout}      - run: pnpm build && pnpm test\n`)],
		[
			"F: * in a quoted cron",
			workflow(checkout).replace(
				"  pull_request:\n",
				'  pull_request:\n  schedule:\n    - cron: "0 3 * * 1"\n',
			),
		],
		[
			"F: & and * in a script",
			workflow(`${checkout}      - run: |\n          ls *.ts && echo done\n`),
		],
		[
			"G: a checkout whose step starts with its name",
			workflow(
				`      - name: Check out\n        uses: ${PIN}\n        with:\n          persist-credentials: false\n`,
			),
		],
		[
			"G: a comment after false",
			workflow(
				`      - uses: ${PIN}\n        with:\n          persist-credentials: false # never kept\n`,
			),
		],
		[
			"G: a comment after the runner",
			workflow(checkout, undefined, "    runs-on: ubuntu-latest # GitHub's\n"),
		],
		["a block of no permissions", workflow(checkout, "permissions: {}\n")],
	])("passes %s", (_what, text) => {
		expect(problems(text), text).toEqual([]);
	});

	it("finds a checkout's settings in its own step and not in the next one", () => {
		const text = workflow(
			`      - name: Check out\n        uses: ${PIN}\n      - name: Other\n        uses: ${PIN.replace("checkout", "setup-node")}\n        with:\n          persist-credentials: false\n`,
		);
		expect(problems(text)).toEqual([`${FILE}:10: a checkout without persist-credentials: false`]);
	});

	it("passes every workflow of this repository", () => {
		const dir = new URL("../../.github/workflows/", import.meta.url);
		const files = readdirSync(dir).filter((name) => /\.ya?ml$/.test(name));
		expect(files.length).toBeGreaterThan(0);
		for (const name of files) {
			const text = readFileSync(new URL(name, dir), "utf8");
			expect(workflowProblems(`.github/workflows/${name}`, text), name).toEqual([]);
		}
	});

	it("reads only workflow files", () => {
		expect(workflowProblems(".github/dependabot.yml", "on: pull_request_target\n")).toEqual([]);
	});
});

// Issue #21: the release is the one workflow whose jobs write, each the least it needs, and it
// runs on a pushed tag `v…` and on nothing else.
describe("the permissions that write", () => {
	const RELEASE = ".github/workflows/release.yml";
	const TRIGGER = 'on:\n  push:\n    tags:\n      - "v*"\n';
	const job = (name: string, permissions: string) =>
		`  ${name}:\n    runs-on: ubuntu-latest\n${permissions}    steps:\n      - run: echo ${name}\n`;
	const release = (on = TRIGGER, top = "permissions:\n  contents: read\n", jobs?: string) =>
		`name: Release\n${on}${top}jobs:\n${
			jobs ??
			job("build", "") +
				job("attest", "    permissions:\n      id-token: write\n      attestations: write\n") +
				job("release", "    permissions:\n      contents: write\n")
		}`;

	it("are named, by workflow and job, and nothing else", () => {
		expect(WRITES).toEqual({
			[RELEASE]: { attest: ["id-token", "attestations"], release: ["contents"] },
		});
	});

	it.each([
		["the release as it is meant", release()],
		[
			"a comment after write",
			release(
				undefined,
				undefined,
				job("release", "    permissions:\n      contents: write # the draft\n"),
			),
		],
		["two tag patterns", release('on:\n  push:\n    tags:\n      - "v*"\n      - "v*.*.*"\n')],
		[
			"a job that reads, beside one that writes",
			release(
				undefined,
				undefined,
				job("release", "    permissions:\n      contents: write\n      actions: read\n"),
			),
		],
	])("passes %s", (_what, text) => {
		expect(workflowProblems(RELEASE, text), text).toEqual([]);
	});

	it.each([
		["a write in the top block", release(undefined, "permissions:\n  contents: write\n")],
		[
			"write-all for the job",
			release(undefined, undefined, job("release", "    permissions: write-all\n")),
		],
		[
			"a job not named",
			release(undefined, undefined, job("build", "    permissions:\n      contents: write\n")),
		],
		[
			"a permission not given to that job",
			release(undefined, undefined, job("attest", "    permissions:\n      contents: write\n")),
		],
		[
			"the signing token in the job that publishes",
			release(undefined, undefined, job("release", "    permissions:\n      id-token: write\n")),
		],
		[
			"a value other than write",
			release(undefined, undefined, job("release", "    permissions:\n      contents: admin\n")),
		],
		["a pull request as well", release(`${TRIGGER}  pull_request:\n`)],
		["a manual start as well", release(`${TRIGGER}  workflow_dispatch:\n`)],
		["a schedule as well", release(`${TRIGGER}  schedule:\n    - cron: "0 4 * * 1"\n`)],
		["a branch as well", release('on:\n  push:\n    branches: [main]\n    tags:\n      - "v*"\n')],
		["a branch instead", release("on:\n  push:\n    branches:\n      - main\n")],
		["every push", release("on: push\n")],
		["every tag", release('on:\n  push:\n    tags:\n      - "*"\n')],
		["tags in brackets", release("on:\n  push:\n    tags: [v1]\n")],
		["no tag", release("on:\n  push:\n    tags:\n")],
	])("refuses %s", (_what, text) => {
		expect(workflowProblems(RELEASE, text).length, text).toBeGreaterThan(0);
	});

	it("refuses the same jobs in a workflow of another name", () => {
		expect(workflowProblems(".github/workflows/other.yml", release())).toHaveLength(3);
	});

	// A job that writes takes what another job built and hands it on: it runs neither the
	// repository's code nor its dependencies.
	const writer = (steps: string) =>
		release(
			undefined,
			undefined,
			`  release:\n    runs-on: ubuntu-latest\n    permissions:\n      contents: write\n    steps:\n${steps}`,
		);
	const SETUP_NODE = "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0";
	const PNPM = "pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1";
	const DOWNLOAD = "actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2";

	it.each([
		[
			"a download and a shell command",
			`      - uses: ${DOWNLOAD}\n      - run: sha256sum --check SHA256SUMS\n`,
		],
		[
			"a script with no tool of the repository",
			"      - run: |\n          cd release\n          gh release create v1 -- node_modules.txt\n",
		],
	])("passes, in a job that writes, %s", (_what, steps) => {
		expect(workflowProblems(RELEASE, writer(steps))).toEqual([]);
	});

	it.each([
		[
			"actions/checkout",
			`      - uses: ${PIN}\n        with:\n          persist-credentials: false\n`,
		],
		["actions/setup-node", `      - uses: ${SETUP_NODE}\n`],
		["pnpm/action-setup", `      - uses: ${PNPM}\n`],
		["pnpm", "      - run: pnpm install --frozen-lockfile\n"],
		["npm", "      - run: npm ci\n"],
		["npx", "      - run: npx something\n"],
		["node", "      - run: node -e 1\n"],
		["node by its path", "      - run: /usr/bin/node -e 1\n"],
		["a script of the repository", "      - run: bash scripts/anything.sh\n"],
		["pnpm inside a script", "      - run: |\n          cd release\n          pnpm exec tool\n"],
		[
			"node inside a script",
			"      - run: |\n          set -e\n          node scripts/release-manifest.ts write a b\n",
		],
	])("refuses, in a job that writes, %s", (_what, steps) => {
		expect(workflowProblems(RELEASE, writer(steps)).length, steps).toBeGreaterThan(0);
	});

	it("lets a job that does not write install and run the repository's code", () => {
		const build = `  build:\n    runs-on: ubuntu-latest\n    steps:\n${checkout}      - uses: ${PNPM}\n      - run: pnpm install --frozen-lockfile\n      - run: node scripts/release-manifest.ts check-dist dist\n`;
		const text = release(
			undefined,
			undefined,
			`${build}${job("release", "    permissions:\n      contents: write\n")}`,
		);
		expect(workflowProblems(RELEASE, text)).toEqual([]);
	});
});

// #91: the run's own token is handed to a step only by the jobs TOKEN_READERS names.
describe("the run's own token", () => {
	const CHECKS = ".github/workflows/checks.yml";
	/** What GitHub reads as an expression, written here as plain text. */
	const expression = (inner: string) => `$\{{ ${inner} }}`;
	const head = "name: X\non:\n  push:\npermissions:\n  contents: read\n";
	/** A workflow of one job, `name`, whose one step hands on `value` through its environment. */
	const handing = (name: string, value: string) =>
		`${head}jobs:\n  ${name}:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node scripts/repo-settings.ts --token\n        env:\n          T: ${value}\n`;
	const token = expression("github.token");
	const refused = (text: string) =>
		workflowProblems(CHECKS, text).some((one) => one.includes("the run's own token"));

	it("is named for two jobs, by workflow", () => {
		expect(TOKEN_READERS).toEqual({
			".github/workflows/checks.yml": ["settings"],
			".github/workflows/release.yml": ["release"],
		});
	});

	it("may be handed on by a job TOKEN_READERS names", () => {
		expect(workflowProblems(CHECKS, handing("settings", token))).toEqual([]);
	});

	it.each([
		["the token", token],
		["the token in brackets", expression("github['token']")],
		["the token with spaces", expression("github . token")],
		["the whole context, which holds it", expression("toJSON(github)")],
	])("is refused in another job: %s", (_what, value) => {
		expect(refused(handing("check", value))).toBe(true);
	});

	it("is refused for the same job name in another workflow", () => {
		const found = workflowProblems(FILE, handing("settings", token));
		expect(found.some((one) => one.includes("the run's own token"))).toBe(true);
	});

	it("is refused inside a script, and at the top of a file", () => {
		const script = `${head}jobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n          curl -H "authorization: Bearer ${token}" x\n`;
		expect(refused(script)).toBe(true);
		const top = `${head}env:\n  T: ${token}\njobs:\n  settings:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`;
		expect(refused(top)).toBe(true);
	});

	it("leaves the rest of the context alone", () => {
		for (const field of [
			"github.repository",
			"github.event.repository.fork",
			"github.event_name",
		]) {
			expect(workflowProblems(CHECKS, handing("check", expression(field))), field).toEqual([]);
		}
	});
});
