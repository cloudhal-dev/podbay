/**
 * The repository's settings against their record (issue #91, rule S16).
 *
 *   node scripts/repo-settings.ts           the maintainer's run, with their own `gh` login: every
 *                                           recorded setting and every ruleset, bypass actors too
 *   node scripts/repo-settings.ts --token   CI's weekly run, with the run's own read-only token in
 *                                           READ_TOKEN: what such a token can read
 *
 * Exit 1 with one line per difference, in either direction; 0 when GitHub and the record agree.
 *
 * **The record** is `.github/rulesets/*.json` (one file a ruleset, as GitHub takes it) and
 * `.github/repository.json`: the rulesets recorded and not yet applied (`pendingRulesets`), and
 * one line a setting, with the endpoint it is read from, the field and the value, and who can
 * read it (`reader`). docs/repository.md says why each setting is what it is.
 *
 * **Who can read what** (GitHub's documentation, read 2026-11-30; docs/repository.md, section 6):
 * the rulesets, `GET /repos/{repo}` and private vulnerability reporting need the "Metadata"
 * permission (read), which every token of the repository has; the environments need "Actions"
 * (read), which the job asks for. A ruleset's `bypass_actors` "is only returned if the user
 * making the API request has write access to the ruleset", so the token's run leaves them out.
 * The merge settings need `contents: write`, `security_and_analysis` an administrator, and the
 * rest (Actions' permissions, code scanning's default setup, the runners, immutable releases,
 * Dependabot) the "Administration" permission, which a workflow's token cannot be given: those
 * are the maintainer's (`reader: "maintainer"`).
 *
 * Only GET requests are made. Nothing is written, on GitHub or here.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

/** Who reads a setting: the workflow's own read-only token, or a maintainer's `gh` login. */
export type Reader = "token" | "maintainer";

export interface Setting {
	reader: Reader;
	/** The endpoint after `repos/{repository}`: "" for the repository itself. */
	path: string;
	/** A field of the answer, dotted for a nested one; `@…` is a view of the answer (`VIEWS`). */
	field: string;
	value: unknown;
}

export interface SettingsRecord {
	repository: string;
	pendingRulesets: string[];
	settings: Setting[];
}

/** One answer of the API: its status and its body as JSON (null when it has none). */
export interface Answer {
	status: number;
	body: unknown;
}

/** Asks the API one GET, by a path such as `repos/owner/name/rulesets`. */
export type Api = (path: string) => Promise<Answer>;

/**
 * The repository the record is of. The record must name it, and every request names it from
 * here, never from the file. A move of the repository changes it here and in the record.
 */
export const REPOSITORY = "cloudhal-dev/podbay";
/**
 * Every endpoint a setting may be read from, after `repos/{REPOSITORY}`. A setting naming any
 * other is refused before anything is asked, and a request is built from this list, never from
 * the text of the file: what the record says chooses an entry here and nothing more.
 */
export const ENDPOINTS = [
	"",
	"/private-vulnerability-reporting",
	"/environments",
	"/environments/release",
	"/environments/release/deployment-branch-policies",
	"/vulnerability-alerts",
	"/automated-security-fixes",
	"/code-scanning/default-setup",
	"/actions/permissions",
	"/actions/permissions/selected-actions",
	"/actions/permissions/workflow",
	"/actions/permissions/fork-pr-contributor-approval",
	"/actions/permissions/artifact-and-log-retention",
	"/immutable-releases",
	"/actions/runners",
] as const;
const PREFIX = `repos/${REPOSITORY}`;
const ESCAPED_PREFIX = PREFIX.replace(/[.*+?^$()|[\]{}\\/]/g, "\\$&");
const RULESET_PATH = new RegExp(`^${ESCAPED_PREFIX}\\/rulesets\\/([1-9]\\d{0,15})$`);

/** The endpoint of `ENDPOINTS` a setting names, or an error: nothing else is ever asked. */
export function endpointOf(path: string): (typeof ENDPOINTS)[number] {
	const found = ENDPOINTS.find((one) => one === path);
	if (found === undefined) {
		throw new Error(`.github/repository.json: "${path}" is not an endpoint of ENDPOINTS`);
	}
	return found;
}

/**
 * The path a reader asks, rebuilt from constants: `repos/{REPOSITORY}` and an entry of
 * `ENDPOINTS`, the list of rulesets, or one ruleset by its number. Anything else (another
 * repository, `..`, a scheme or a host, a query of its own) is refused before a request is made.
 */
export function apiPath(path: string): string {
	for (const endpoint of ENDPOINTS)
		if (path === `${PREFIX}${endpoint}`) return `${PREFIX}${endpoint}`;
	if (path === `${PREFIX}/rulesets?per_page=100`) return `${PREFIX}/rulesets?per_page=100`;
	const ruleset = RULESET_PATH.exec(path);
	if (ruleset !== null) return `${PREFIX}/rulesets/${Number(ruleset[1])}`;
	throw new Error(`repo-settings: "${path}" is not a path this script asks`);
}

type Json = { [key: string]: unknown };
const isObject = (value: unknown): value is Json =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The keys of a ruleset that are GitHub's own bookkeeping and no setting: never in a record. Any
 * other key GitHub answers and the record lacks is a difference.
 */
const RULESET_BOOKKEEPING = new Set([
	"id",
	"node_id",
	"source",
	"source_type",
	"_links",
	"created_at",
	"updated_at",
	"current_user_can_bypass",
]);

/** A value with its object keys in order, rules by type and required checks by name. */
export function canonical(value: unknown, key = ""): unknown {
	if (Array.isArray(value)) {
		const items = value.map((item) => canonical(item));
		const by = (name: string) => (item: unknown) =>
			isObject(item) ? String(item[name] ?? "") : JSON.stringify(item);
		if (key === "rules") return items.sort((a, b) => by("type")(a).localeCompare(by("type")(b)));
		if (key === "required_status_checks") {
			return items.sort((a, b) => by("context")(a).localeCompare(by("context")(b)));
		}
		return items;
	}
	if (!isObject(value)) return value;
	return Object.fromEntries(
		Object.keys(value)
			.sort()
			.map((name) => [name, canonical(value[name], name)]),
	);
}

const show = (value: unknown) => (value === undefined ? "nothing" : JSON.stringify(value));

/** Every place where two values differ, as `path: the record says X, GitHub says Y`. */
export function differences(recorded: unknown, live: unknown, path: string): string[] {
	const a = canonical(recorded);
	const b = canonical(live);
	if (isObject(a) && isObject(b)) {
		const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
		return keys.flatMap((key) => differences(a[key], b[key], `${path}.${key}`));
	}
	if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
		return a.flatMap((item, index) => differences(item, b[index], `${path}[${index}]`));
	}
	if (JSON.stringify(a) === JSON.stringify(b)) return [];
	return [`${path}: the record says ${show(a)}, GitHub says ${show(b)}`];
}

/**
 * The rulesets GitHub holds against the recorded ones, by name, both ways: one GitHub holds and
 * the record does not, one recorded and not on GitHub (unless it is pending), one pending that
 * GitHub holds (the record must say it is applied), and every field of each. Without
 * `withBypass` (the token's run) the bypass actors are not compared: GitHub does not show them.
 */
export function compareRulesets(
	recorded: readonly Json[],
	live: readonly Json[],
	pending: readonly string[],
	withBypass: boolean,
): string[] {
	const problems: string[] = [];
	const byName = (list: readonly Json[], where: string) => {
		const map = new Map<string, Json>();
		for (const ruleset of list) {
			const name = String(ruleset.name ?? "");
			if (map.has(name)) problems.push(`ruleset "${name}": two of that name ${where}`);
			map.set(name, ruleset);
		}
		return map;
	};
	const record = byName(recorded, "in the record");
	const github = byName(live, "on GitHub");
	for (const name of pending) {
		if (!record.has(name)) problems.push(`ruleset "${name}": pending, but no file records it`);
		if (github.has(name)) {
			problems.push(
				`ruleset "${name}": on GitHub, and recorded as not yet applied: take it out of pendingRulesets in .github/repository.json and say so in docs/repository.md`,
			);
		}
	}
	for (const [name, file] of record) {
		const held = github.get(name);
		if (held === undefined) {
			if (!pending.includes(name)) problems.push(`ruleset "${name}": recorded, not on GitHub`);
			continue;
		}
		const { bypass_actors: recordedBypass, ...rest } = file;
		const view: Json = {};
		for (const [key, value] of Object.entries(held)) {
			if (RULESET_BOOKKEEPING.has(key) || key === "bypass_actors") continue;
			view[key] = value;
		}
		problems.push(...differences(rest, view, `ruleset "${name}"`));
		if (withBypass) {
			problems.push(
				...differences(recordedBypass, held.bypass_actors, `ruleset "${name}".bypass_actors`),
			);
		}
	}
	for (const name of github.keys()) {
		if (!record.has(name)) {
			problems.push(`ruleset "${name}": on GitHub, and no file in .github/rulesets/ records it`);
		}
	}
	return problems;
}

/** A view of an answer, for a setting whose field starts with `@`. */
const VIEWS: Readonly<Record<string, (answer: Answer) => unknown>> = {
	/** The status of the answer: `GET …/vulnerability-alerts` answers 204 when they are on. */
	"@status": (answer) => answer.status,
	/** The names of the environments. */
	"@names": (answer) =>
		(isObject(answer.body) && Array.isArray(answer.body.environments)
			? answer.body.environments
			: []
		)
			.map((one: unknown) => (isObject(one) ? String(one.name) : ""))
			.sort(),
	/** An environment's protection rules, by type, with who reviews and whether they may approve their own. */
	"@protection": (answer) =>
		(isObject(answer.body) && Array.isArray(answer.body.protection_rules)
			? answer.body.protection_rules
			: []
		)
			.map((rule: unknown) => {
				if (!isObject(rule)) return "";
				if (rule.type === "wait_timer") return `wait_timer: ${String(rule.wait_timer)}`;
				if (rule.type !== "required_reviewers") return String(rule.type);
				const who = (Array.isArray(rule.reviewers) ? rule.reviewers : [])
					.map((one: unknown) =>
						isObject(one) && isObject(one.reviewer)
							? `${String(one.type)} ${String(one.reviewer.id)}`
							: "?",
					)
					.sort()
					.join(", ");
				const self = rule.prevent_self_review === true ? "no self review" : "self review allowed";
				return `required_reviewers: ${who}, ${self}`;
			})
			.sort(),
	/** The branches and tags an environment deploys from. */
	"@policies": (answer) =>
		(isObject(answer.body) && Array.isArray(answer.body.branch_policies)
			? answer.body.branch_policies
			: []
		)
			.map((one: unknown) =>
				isObject(one) ? `${String(one.type ?? "branch")} ${String(one.name)}` : "",
			)
			.sort(),
};

/** The value a setting names in an answer. */
export function settingValue(answer: Answer, field: string): unknown {
	const view = VIEWS[field];
	if (view !== undefined) return view(answer);
	let value: unknown = answer.body;
	for (const part of field.split(".")) value = isObject(value) ? value[part] : undefined;
	return value;
}

/** The recorded settings a reader can read, against GitHub's answers. */
export async function compareSettings(
	record: SettingsRecord,
	reader: Reader,
	api: Api,
): Promise<string[]> {
	const problems: string[] = [];
	const answers = new Map<string, Answer>();
	for (const setting of record.settings) {
		if (reader === "token" && setting.reader !== "token") continue;
		const path = `${PREFIX}${endpointOf(setting.path)}`;
		let answer = answers.get(path);
		if (answer === undefined) {
			answer = await api(path);
			answers.set(path, answer);
		}
		const readable =
			answer.status === 200 || (setting.field === "@status" && [204, 404].includes(answer.status));
		if (!readable) {
			problems.push(`${path}: GitHub answered ${answer.status}; ${setting.field} was not read`);
			continue;
		}
		problems.push(
			...differences(
				setting.value,
				settingValue(answer, setting.field),
				`${path} ${setting.field}`,
			),
		);
	}
	return problems;
}

/** Every ruleset GitHub holds for the repository, each read whole. */
export async function liveRulesets(repository: string, api: Api): Promise<Json[] | string> {
	const list = await api(`repos/${repository}/rulesets?per_page=100`);
	if (list.status !== 200 || !Array.isArray(list.body)) {
		return `repos/${repository}/rulesets: GitHub answered ${list.status}; no ruleset was read`;
	}
	const rulesets: Json[] = [];
	for (const one of list.body) {
		const id = isObject(one) ? one.id : undefined;
		if (typeof id !== "number") return `repos/${repository}/rulesets: an entry without an id`;
		const full = await api(`repos/${repository}/rulesets/${id}`);
		if (full.status !== 200 || !isObject(full.body)) {
			return `repos/${repository}/rulesets/${id}: GitHub answered ${full.status}`;
		}
		rulesets.push(full.body);
	}
	return rulesets;
}

/** Everything a reader can compare: the rulesets and the settings. */
export async function compareAll(
	record: SettingsRecord,
	recordedRulesets: readonly Json[],
	reader: Reader,
	api: Api,
): Promise<string[]> {
	const live = await liveRulesets(record.repository, api);
	const rulesets =
		typeof live === "string"
			? [live]
			: compareRulesets(recordedRulesets, live, record.pendingRulesets, reader === "maintainer");
	return [...rulesets, ...(await compareSettings(record, reader, api))];
}

/** The record as written in the repository, refused when it is not of the expected form. */
export function readRecord(root: URL): { record: SettingsRecord; rulesets: Json[] } {
	const record = JSON.parse(
		readFileSync(new URL(".github/repository.json", root), "utf8"),
	) as SettingsRecord;
	checkRecord(record);
	const dir = new URL(".github/rulesets/", root);
	const rulesets = readdirSync(dir)
		.filter((name) => name.endsWith(".json"))
		.sort()
		.map((name) => JSON.parse(readFileSync(new URL(name, dir), "utf8")) as Json);
	return { record, rulesets };
}

/**
 * Refuses a record that is not of the expected form: another repository than `REPOSITORY`, a
 * setting without a reader, an endpoint not in `ENDPOINTS` (so no `..`, scheme, host or query
 * reaches a request), or a view that does not exist.
 */
export function checkRecord(record: SettingsRecord): void {
	if (record.repository !== REPOSITORY) {
		throw new Error(`.github/repository.json: repository is not ${REPOSITORY}`);
	}
	for (const setting of record.settings) {
		if (setting.reader !== "token" && setting.reader !== "maintainer") {
			throw new Error(`.github/repository.json: ${setting.field} has no reader`);
		}
		endpointOf(setting.path);
		if (setting.field.startsWith("@") && VIEWS[setting.field] === undefined) {
			throw new Error(`.github/repository.json: ${setting.field} is no view`);
		}
	}
}

/** The workflow's reader: the run's token, by HTTPS, GET only. */
function tokenApi(token: string): Api {
	return async (path) => {
		const res = await fetch(`https://api.github.com/${apiPath(path)}`, {
			headers: {
				accept: "application/vnd.github+json",
				authorization: `Bearer ${token}`,
				"x-github-api-version": "2022-11-28",
				"user-agent": "repository-settings-check",
			},
		});
		const text = await res.text();
		return { status: res.status, body: text === "" ? null : JSON.parse(text) };
	};
}

/** The maintainer's reader: their own `gh` login, `gh api` (a GET), with the status read. */
function ghApi(): Api {
	return async (path) => {
		const run = spawnSync("gh", ["api", "--include", "--method", "GET", apiPath(path)], {
			encoding: "utf8",
			maxBuffer: 16 * 1024 * 1024,
		});
		if (run.error !== undefined) throw new Error(`gh: ${run.error.message}`);
		const out = run.stdout.replace(/\r\n/g, "\n");
		const status = Number(/^HTTP\/[\d.]+ (\d{3})/.exec(out)?.[1] ?? 0);
		const blank = out.indexOf("\n\n");
		const text = blank === -1 ? "" : out.slice(blank + 2).trim();
		if (status === 0) throw new Error(`gh api ${path}: ${run.stderr.trim()}`);
		return { status, body: text === "" ? null : JSON.parse(text) };
	};
}

/**
 * Whether this run compares, by the repository it runs in (`REPOSITORY`, unset on a maintainer's
 * machine) and whether that is a fork (`IS_FORK`, from the event). A fork's run compares nothing
 * and passes: its settings are its owner's. Any other run of another name fails: the repository
 * was renamed or moved, and a check that stopped comparing must not look like one that agreed.
 */
export function repositoryGate(
	recorded: string,
	running: string | undefined,
	isFork: string | undefined,
): { compare: true } | { compare: false; code: 0 | 1; message: string } {
	if (running === undefined || running === "" || running === recorded) return { compare: true };
	if (isFork === "true") {
		return {
			compare: false,
			code: 0,
			message: `repo-settings: a fork (${running}); the record is of ${recorded}; nothing compared`,
		};
	}
	return {
		compare: false,
		code: 1,
		message: `repo-settings: the record is of ${recorded}, this run of ${running}, which is not a fork: renamed or moved? Change REPOSITORY in scripts/repo-settings.ts and "repository" in .github/repository.json with the move`,
	};
}

async function main(): Promise<number> {
	const reader: Reader = process.argv.includes("--token") ? "token" : "maintainer";
	const { record, rulesets } = readRecord(new URL("../", import.meta.url));
	const gate = repositoryGate(record.repository, process.env.REPOSITORY, process.env.IS_FORK);
	if (!gate.compare) {
		(gate.code === 0 ? process.stdout : process.stderr).write(`${gate.message}\n`);
		return gate.code;
	}
	let api: Api;
	if (reader === "token") {
		const token = process.env.READ_TOKEN ?? "";
		if (token === "") {
			process.stderr.write(
				"repo-settings: --token reads the token from READ_TOKEN, which is empty\n",
			);
			return 2;
		}
		api = tokenApi(token);
	} else {
		api = ghApi();
	}
	const problems = await compareAll(record, rulesets, reader, api);
	for (const problem of problems) process.stderr.write(`${problem}\n`);
	const compared = record.settings.filter(
		(one) => reader === "maintainer" || one.reader === "token",
	);
	process.stdout.write(
		`repo-settings (${reader}): ${rulesets.length} ruleset file(s), ${compared.length} setting(s), ${problems.length} difference(s)\n`,
	);
	return problems.length === 0 ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
	main().then(
		(code) => process.exit(code),
		(error: unknown) => {
			process.stderr.write(
				`repo-settings: ${error instanceof Error ? error.message : String(error)}\n`,
			);
			process.exit(2);
		},
	);
}
