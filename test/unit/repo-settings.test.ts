// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the repository's settings are compared with their record (issue #91, rule S16). The
 * comparison fails on a difference either way: a ruleset or a value GitHub holds that the record
 * does not, and one the record holds that GitHub does not. The weekly job reads with the run's
 * own read-only token, which sees no bypass actor; the maintainer's run reads everything.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { workflowProblems } from "../../scripts/checks/workflows.ts";
import {
	type Answer,
	type Api,
	apiPath,
	checkRecord,
	compareAll,
	compareRulesets,
	compareSettings,
	ENDPOINTS,
	REPOSITORY,
	readRecord,
	repositoryGate,
	type SettingsRecord,
} from "../../scripts/repo-settings.ts";

const root = new URL("../../", import.meta.url);
const { record, rulesets } = readRecord(root);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** What GitHub answers for a recorded ruleset: the record, with GitHub's bookkeeping added. */
const asGitHub = (ruleset: Record<string, unknown>, id: number): Record<string, unknown> => ({
	id,
	node_id: `RRS_${id}`,
	source: record.repository,
	source_type: "Repository",
	created_at: "2026-11-18T09:26:25.021Z",
	updated_at: "2026-11-18T09:26:25.021Z",
	current_user_can_bypass: "never",
	_links: { self: { href: `https://api.example.test/${id}` } },
	...clone(ruleset),
});
const applied = rulesets.filter((one) => !record.pendingRulesets.includes(String(one.name)));
const live = () => applied.map((one, index) => asGitHub(one, index + 1));
/** As the run's token sees them: no bypass actors. */
const liveForToken = () =>
	live().map(({ bypass_actors: _hidden, ...rest }) => rest as Record<string, unknown>);

describe("the record", () => {
	it("is the repository's, with a reader for every setting", () => {
		const manifest = JSON.parse(readFileSync(new URL("package.json", root), "utf8")) as {
			repository: { url: string };
		};
		expect(manifest.repository.url).toContain(`github.com/${record.repository}.git`);
		expect(record.settings.length).toBeGreaterThan(0);
		for (const setting of record.settings)
			expect(["token", "maintainer"]).toContain(setting.reader);
	});

	it("names each ruleset once, and each pending one has its file", () => {
		const names = rulesets.map((one) => one.name);
		expect(new Set(names).size).toBe(names.length);
		for (const name of record.pendingRulesets) expect(names).toContain(name);
	});

	it("gives the token only what a token of the repository can read", () => {
		// GitHub's documentation (docs/repository.md, section 6): Metadata and Actions, read.
		const tokenPaths = new Set(
			record.settings.filter((one) => one.reader === "token").map((one) => one.path),
		);
		for (const path of tokenPaths) {
			expect(path, path).toMatch(/^(|\/private-vulnerability-reporting|\/environments(\/.*)?)$/);
		}
		const merge = record.settings.filter((one) => /^(?:allow_|delete_branch)/.test(one.field));
		expect(merge.length).toBeGreaterThan(0);
		for (const one of merge) expect(one.reader, one.field).toBe("maintainer");
		for (const one of record.settings.filter((s) => s.field.startsWith("security_and_analysis")))
			expect(one.reader, one.field).toBe("maintainer");
	});
});

describe("what is asked of GitHub", () => {
	const prefix = `repos/${REPOSITORY}`;

	it("is the recorded repository, named by the script and not by the file", () => {
		expect(record.repository).toBe(REPOSITORY);
		expect(() => checkRecord({ ...clone(record), repository: "someone/else" })).toThrow(
			/is not cloudhal-dev\/podbay/,
		);
	});

	it.each([
		["a step up", "/../../users/someone"],
		["a step up inside a known one", "/environments/../actions/secrets"],
		["a scheme and a host", "https://evil.test/x"],
		["a host", "//evil.test/x"],
		["a query of its own", "/environments?per_page=1"],
		["an endpoint not on the list", "/actions/secrets"],
		["a known one without its slash", "environments"],
	])("refuses a setting that names %s", (_what, path) => {
		const changed = clone(record);
		const first = changed.settings[0];
		if (first === undefined) throw new Error("the record has a setting");
		first.path = path;
		expect(() => checkRecord(changed)).toThrow(/is not an endpoint of ENDPOINTS/);
	});

	it("is rebuilt from the script's constants, and nothing else is asked", () => {
		for (const endpoint of ENDPOINTS)
			expect(apiPath(`${prefix}${endpoint}`)).toBe(`${prefix}${endpoint}`);
		expect(apiPath(`${prefix}/rulesets?per_page=100`)).toBe(`${prefix}/rulesets?per_page=100`);
		expect(apiPath(`${prefix}/rulesets/27536582`)).toBe(`${prefix}/rulesets/27536582`);
		for (const path of [
			"repos/someone/else",
			`${prefix}/../../user`,
			`${prefix}/rulesets/0`,
			`${prefix}/rulesets/1/history`,
			`${prefix}/rulesets/1?x=1`,
			`${prefix}/actions/secrets`,
			`https://evil.test/${prefix}`,
			`${prefix}/environments/other`,
		]) {
			expect(() => apiPath(path), path).toThrow(/is not a path this script asks/);
		}
	});
});

describe("the rulesets", () => {
	it("agree when GitHub holds what is recorded, in any order of rules and checks", () => {
		const held = live();
		for (const one of held) (one.rules as unknown[]).reverse();
		expect(compareRulesets(rulesets, held, record.pendingRulesets, true)).toEqual([]);
		expect(compareRulesets(rulesets, liveForToken(), record.pendingRulesets, false)).toEqual([]);
	});

	it("differ when a required check is added on GitHub, and when one is taken away", () => {
		const added = live();
		const main = added.find((one) => one.name === "main") as Record<string, unknown>;
		const checks = (main.rules as { type: string; parameters?: Record<string, unknown> }[]).find(
			(rule) => rule.type === "required_status_checks",
		)?.parameters?.required_status_checks as { context: string }[];
		checks.push({ context: "pnpm e2e (firefox)" });
		expect(compareRulesets(rulesets, added, record.pendingRulesets, true)).toHaveLength(1);
		checks.splice(0, 2);
		expect(compareRulesets(rulesets, added, record.pendingRulesets, true).join("\n")).toContain(
			'ruleset "main"',
		);
	});

	it("differ when GitHub holds a ruleset the record does not, and the other way", () => {
		const extra = [...live(), asGitHub({ name: "someone's", target: "branch", rules: [] }, 99)];
		expect(compareRulesets(rulesets, extra, record.pendingRulesets, true)).toEqual([
			`ruleset "someone's": on GitHub, and no file in .github/rulesets/ records it`,
		]);
		const missing = live().filter((one) => one.name !== "release tags");
		expect(compareRulesets(rulesets, missing, record.pendingRulesets, true)).toEqual([
			'ruleset "release tags": recorded, not on GitHub',
		]);
	});

	it("differ when a pending ruleset is applied and the record still calls it pending", () => {
		const pending = rulesets.filter((one) => record.pendingRulesets.includes(String(one.name)));
		expect(pending.length).toBeGreaterThan(0);
		const all = [...live(), ...pending.map((one, index) => asGitHub(one, 50 + index))];
		const problems = compareRulesets(rulesets, all, record.pendingRulesets, true);
		expect(problems).toHaveLength(pending.length);
		expect(problems[0]).toContain("recorded as not yet applied");
		// Once the record says it is applied, the same GitHub agrees with it.
		expect(compareRulesets(rulesets, all, [], true)).toEqual([]);
	});

	it("differ when GitHub answers a field the record lacks", () => {
		const held = live();
		(held[0] as Record<string, unknown>).new_setting = true;
		expect(compareRulesets(rulesets, held, record.pendingRulesets, true)).toEqual([
			`ruleset "${String(held[0]?.name)}".new_setting: the record says nothing, GitHub says true`,
		]);
	});

	it("compare the bypass actors in the maintainer's run only", () => {
		const held = live();
		const main = held.find((one) => one.name === "main") as Record<string, unknown>;
		main.bypass_actors = [{ actor_id: 1, actor_type: "OrganizationAdmin", bypass_mode: "always" }];
		expect(compareRulesets(rulesets, held, record.pendingRulesets, true).join("\n")).toContain(
			"bypass_actors",
		);
		expect(compareRulesets(rulesets, held, record.pendingRulesets, false)).toEqual([]);
	});
});

/** A GitHub of the test: answers built from the record itself, or a status it is told. */
function fakeGitHub(
	settings: SettingsRecord,
	rulesetsHeld: Record<string, unknown>[],
	status: Record<string, number> = {},
): { api: Api; asked: string[] } {
	const asked: string[] = [];
	const bodies = new Map<string, Record<string, unknown>>();
	const put = (path: string, field: string, value: unknown) => {
		const body = bodies.get(path) ?? {};
		if (field === "@names") {
			body.environments = (value as string[]).map((name) => ({ name }));
		} else if (field === "@protection") {
			body.protection_rules = (value as string[]).map((rule) => {
				if (!rule.startsWith("required_reviewers")) return { type: rule };
				const id = Number(/User (\d+)/.exec(rule)?.[1]);
				return {
					type: "required_reviewers",
					prevent_self_review: !rule.endsWith("self review allowed"),
					reviewers: [{ type: "User", reviewer: { id, login: "lead" } }],
				};
			});
		} else if (field === "@policies") {
			body.branch_policies = (value as string[]).map((one) => {
				const [type, name] = one.split(" ");
				return { id: 1, name, type };
			});
		} else if (field !== "@status") {
			let at = body;
			const parts = field.split(".");
			for (const part of parts.slice(0, -1)) {
				at[part] = (at[part] as Record<string, unknown> | undefined) ?? {};
				at = at[part] as Record<string, unknown>;
			}
			at[parts.at(-1) as string] = clone(value);
		}
		bodies.set(path, body);
	};
	for (const one of settings.settings)
		put(`repos/${settings.repository}${one.path}`, one.field, one.value);
	const api: Api = async (path) => {
		asked.push(path);
		const base = `repos/${settings.repository}/rulesets`;
		if (path === `${base}?per_page=100`) {
			return { status: 200, body: rulesetsHeld.map(({ id, name }) => ({ id, name })) };
		}
		if (path.startsWith(`${base}/`)) {
			const id = Number(path.slice(base.length + 1));
			return { status: 200, body: rulesetsHeld.find((one) => one.id === id) ?? null };
		}
		const told = status[path];
		if (path.endsWith("/vulnerability-alerts")) return { status: told ?? 204, body: null };
		if (told !== undefined) return { status: told, body: { message: "refused" } };
		return { status: 200, body: bodies.get(path) ?? {} } satisfies Answer;
	};
	return { api, asked };
}

describe("the settings", () => {
	it("agree with a GitHub that holds the record, for both readers", async () => {
		for (const reader of ["token", "maintainer"] as const) {
			const { api } = fakeGitHub(record, reader === "token" ? liveForToken() : live());
			expect(await compareAll(record, rulesets, reader, api), reader).toEqual([]);
		}
	});

	it("differ when one value on GitHub is not the record's", async () => {
		const changed = clone(record);
		const signoff = changed.settings.find((one) => one.field === "web_commit_signoff_required");
		if (signoff === undefined) throw new Error("the record names the sign-off");
		signoff.value = false;
		const { api } = fakeGitHub(changed, live());
		expect(await compareSettings(record, "token", api)).toEqual([
			`repos/${record.repository} web_commit_signoff_required: the record says true, GitHub says false`,
		]);
	});

	it("differ when the lead's review of the release is gone or another reviewer is added", async () => {
		const changed = clone(record);
		const protection = changed.settings.find((one) => one.field === "@protection");
		if (protection === undefined) throw new Error("the record names the environment's rules");
		protection.value = ["branch_policy"];
		expect(await compareSettings(record, "token", fakeGitHub(changed, live()).api)).toHaveLength(1);
	});

	it("differ when vulnerability alerts are off: GitHub answers 404", async () => {
		const { api } = fakeGitHub(record, live(), {
			[`repos/${record.repository}/vulnerability-alerts`]: 404,
		});
		expect(await compareSettings(record, "maintainer", api)).toEqual([
			`repos/${record.repository}/vulnerability-alerts @status: the record says 204, GitHub says 404`,
		]);
	});

	it("fail when GitHub does not answer: a setting not read is not a setting that agrees", async () => {
		const { api } = fakeGitHub(record, live(), {
			[`repos/${record.repository}/environments/release`]: 403,
		});
		const problems = await compareSettings(record, "token", api);
		expect(problems.length).toBeGreaterThan(0);
		for (const problem of problems) expect(problem).toContain("GitHub answered 403");
	});

	it("are read by the token only where a token can read them", async () => {
		const { api, asked } = fakeGitHub(record, liveForToken());
		await compareAll(record, rulesets, "token", api);
		for (const path of asked) {
			expect(path).not.toMatch(
				/actions\/permissions|code-scanning|vulnerability-alerts|automated-security|immutable|runners/,
			);
		}
	});
});

describe("the weekly job", () => {
	const workflow = readFileSync(new URL(".github/workflows/checks.yml", root), "utf8");
	const job = (() => {
		const start = workflow.indexOf("\n  settings:\n");
		expect(start, "the settings job").toBeGreaterThan(0);
		const next = workflow.slice(start + 1).search(/\n {2}[a-z-]+:\n/);
		return workflow.slice(start, next === -1 ? undefined : start + 1 + next);
	})();

	it("runs the token's comparison on main, never on a pull request", () => {
		expect(job).toContain("\n      - run: node scripts/repo-settings.ts --token\n");
		expect(job).toContain("\n    if: github.event_name != 'pull_request'\n");
		expect(workflow).toMatch(/\n {2}schedule:\n {4}- cron: /);
	});

	it("holds read permissions only and the run's own token, no secret", () => {
		const permissions = /\n {4}permissions:\n((?: {6}[a-z-]+: [a-z]+\n)+)/.exec(job)?.[1] ?? "";
		expect(
			permissions
				.trim()
				.split("\n")
				.map((line) => line.trim()),
		).toEqual(["contents: read", "actions: read"]);
		// What GitHub reads as an expression, written here as plain text.
		expect(job).toContain(`READ_TOKEN: $\{{ github.token }}`);
		expect(job).not.toMatch(/secrets/);
		expect(workflowProblems(".github/workflows/checks.yml", workflow)).toEqual([]);
	});

	it("tells the script whether the run is a fork's", () => {
		expect(job).toContain(`IS_FORK: $\{{ github.event.repository.fork }}`);
		expect(job).toContain(`REPOSITORY: $\{{ github.repository }}`);
	});
});

describe("a run in another repository", () => {
	const recorded = record.repository;

	it("compares when it is the recorded repository, or when none is named (a maintainer)", () => {
		expect(repositoryGate(recorded, recorded, "false")).toEqual({ compare: true });
		expect(repositoryGate(recorded, undefined, undefined)).toEqual({ compare: true });
		expect(repositoryGate(recorded, "", undefined)).toEqual({ compare: true });
	});

	it("passes without comparing in a fork: its settings are its owner's", () => {
		expect(repositoryGate(recorded, "someone/podbay", "true")).toMatchObject({
			compare: false,
			code: 0,
		});
	});

	it("fails when it is not a fork: the repository was renamed or moved", () => {
		for (const fork of ["false", "", undefined]) {
			const gate = repositoryGate(recorded, "cloudhal-dev/renamed", fork);
			expect(gate, String(fork)).toMatchObject({ compare: false, code: 1 });
			expect(gate.compare ? "" : gate.message).toContain("not a fork");
		}
	});
});
