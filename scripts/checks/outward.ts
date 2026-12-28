/**
 * S12: outward requests are constrained. Every request the Worker can make off the machine is
 * named in `OUTWARD` below, with the file that makes it, and nothing else in code the Worker can
 * reach makes one. The requests the Worker makes to its own parts (a Durable Object's `fetch`)
 * are named in `INTERNAL`.
 *
 * In every file the Worker can reach (`workers/`, the shell's `apps/podbay/shared/`, `packages/`,
 * and each module's `worker/` and `shared/`), the check refuses:
 *
 * - a call of the global `fetch`, a reference to it, or `globalThis`, `self` or `window` before
 *   it: no outward `fetch` is allowed today, so a feature that needs one adds the one helper
 *   rule S12 asks for (a public https host, no redirect) and names it here first;
 * - `.fetch` on anything that `INTERNAL` does not name for that file;
 * - an outward WebSocket (`new WebSocket(`) and raw sockets (`cloudflare:sockets`);
 * - a read of a binding that reaches outside (from `wrangler.jsonc`: `send_email`, `ai`) in a
 *   file `OUTWARD` does not name for it, also by `["NAME"]` or by destructuring;
 * - a function of a dependency that makes a request (`REQUESTING_IMPORTS`) in a file `OUTWARD`
 *   does not name for it.
 *
 * And in `wrangler.jsonc` it refuses a key this list does not class as outward or local, so a
 * new kind of binding (a service, a browser, a queue) is named here before the Worker has it. It
 * also holds `observability` to one form, which keeps the platform's own line for each call off
 * (rule S7).
 *
 * What a dependency does inside itself is not read here: a dependency's own requests are named
 * when the code that calls it is (`createRemoteJWKSet`), and by review.
 */

import { existsSync } from "node:fs";
import { UI_ONLY_PACKAGES } from "./imports.ts";
import { parseJsonc } from "./ledger.ts";
import { type Check, read, repoFiles } from "./lib.ts";

/** One kind of request the Worker makes off the machine. */
export interface Outward {
	/** What is reached. */
	readonly reaches: string;
	/** When the Worker makes it. */
	readonly when: string;
	/** How the code makes it: a binding of `wrangler.jsonc`, or a function of a dependency. */
	readonly by: { readonly binding: string } | { readonly imported: string; readonly from: string };
	/** The only files that may. */
	readonly files: readonly string[];
}

/** Every request the Worker can make off the machine. */
export const OUTWARD: readonly Outward[] = [
	{
		reaches: "Cloudflare's Email Service: a message leaves (rule S8)",
		when: "the mailbox object's alarm lets a waiting message leave; also held by `pnpm static sender`",
		by: { binding: "send_email" },
		files: ["modules/mail/worker/durableObject/leaving.ts"],
	},
	{
		reaches: "Workers AI: a model is run on mail",
		when: 'only with AGENT_ENABLED exactly "true" (rule D7)',
		by: { binding: "ai" },
		files: [
			"modules/mail/worker/agent/index.ts",
			"modules/mail/worker/agent/auto-draft.ts",
			"modules/mail/worker/lib/tools.ts",
		],
	},
	{
		reaches: "the signing keys of the deployer's Cloudflare Access team, at TEAM_DOMAIN",
		when: "only when the deployer configured Access (POLICY_AUD and TEAM_DOMAIN)",
		by: { imported: "createRemoteJWKSet", from: "jose" },
		files: ["apps/podbay/workers/app.ts"],
	},
];

/** A `.fetch` that stays inside the Worker: a handler, or a Durable Object of its own. */
export interface Internal {
	readonly file: string;
	/** The expression before `.fetch`, as written. */
	readonly receiver: string;
	readonly is: string;
}

export const INTERNAL: readonly Internal[] = [
	{
		file: "apps/podbay/workers/app.ts",
		receiver: "app",
		is: "the Worker's own fetch handler, exported",
	},
	{
		file: "modules/mail/worker/filing.ts",
		receiver: "agent",
		is: "the assistant's Durable Object, woken for new mail",
	},
	{
		file: "modules/mail/worker/routes/live.ts",
		receiver: "c.var.mailboxStub",
		is: "the mailbox's Durable Object, for the open app's connection",
	},
];

/** Keys of `wrangler.jsonc` that are not a way off the machine. */
export const LOCAL_KEYS: readonly string[] = [
	"$schema",
	"name",
	"main",
	"compatibility_date",
	"compatibility_flags",
	"observability",
	"assets",
	"vars",
	"d1_databases",
	"r2_buckets",
	"durable_objects",
	// The inbound queue (ADR-0030): a pointer to an arrival, inside the account, and back to this Worker.
	"queues",
	"migrations",
	"env",
	// Where the Worker answers (docs/live-check.md): ways in, never a request the Worker makes.
	"routes",
	"workers_dev",
	"preview_urls",
];

/** The binding kinds of `wrangler.jsonc` that reach outside, and where the binding's name is. */
const OUTWARD_KINDS: Record<string, (value: unknown) => string[]> = {
	send_email: (value) =>
		Array.isArray(value) ? value.map((one) => String((one as { name?: unknown }).name)) : [],
	ai: (value) => [String((value as { binding?: unknown } | null)?.binding)],
};

/**
 * The packages only the app runs (`UI_ONLY_PACKAGES` of the imports check, which refuses them to
 * the Worker): the browser's requests to the app's own origin are not the Worker's.
 */
const APP_ONLY = new RegExp(`^packages/(${UI_ONLY_PACKAGES.join("|")})/`);
const WORKER_CODE =
	/^(apps\/[^/]+\/(workers|shared)|packages|modules\/[^/]+\/(worker|shared))\/.*\.(ts|tsx|mts|js|mjs)$/;
const WORKER_REACHABLE = { test: (file: string) => WORKER_CODE.test(file) && !APP_ONLY.test(file) };

/**
 * The source with comments taken out and every string's contents blanked, newlines kept. The
 * code inside a template's `${…}` stays code. `strings` keeps the strings, for `["NAME"]`.
 */
export function codeOf(source: string, keepStrings = false): string {
	let out = "";
	let i = 0;
	/** For each open template, how deep its `${` braces are. */
	const templates: number[] = [];
	const blank = (char: string) => (char === "\n" ? "\n" : " ");
	while (i < source.length) {
		const char = source[i] ?? "";
		const next = source[i + 1] ?? "";
		const depth = templates.length;
		if (depth > 0 && templates[depth - 1] === 0) {
			// Inside a template's text.
			if (char === "\\") {
				out += keepStrings ? char + next : blank(char) + blank(next);
				i += 2;
			} else if (char === "`") {
				templates.pop();
				out += char;
				i++;
			} else if (char === "$" && next === "{") {
				templates[depth - 1] = 1;
				out += "${";
				i += 2;
			} else {
				out += keepStrings ? char : blank(char);
				i++;
			}
			continue;
		}
		if (char === "/" && next === "/") {
			while (i < source.length && source[i] !== "\n") i++;
		} else if (char === "/" && next === "*") {
			const end = source.indexOf("*/", i + 2);
			const stop = end === -1 ? source.length : end + 2;
			out += source.slice(i, stop).replace(/[^\n]/g, " ");
			i = stop;
		} else if (char === "/" && regexMayStart(out)) {
			// A regular expression literal: its quotes and backticks are not strings.
			let inClass = false;
			out += char;
			i++;
			while (i < source.length && source[i] !== "\n") {
				const part = source[i] === "\\" ? source.slice(i, i + 2) : (source[i] ?? "");
				if (part === "[") inClass = true;
				else if (part === "]") inClass = false;
				else if (part === "/" && !inClass) break;
				out += keepStrings ? part : part.replace(/[^\n]/g, " ");
				i += part.length;
			}
			if (i < source.length && source[i] === "/") out += source[i++];
		} else if (char === '"' || char === "'") {
			out += char;
			i++;
			while (i < source.length && source[i] !== char && source[i] !== "\n") {
				const step = source[i] === "\\" ? 2 : 1;
				const part = source.slice(i, i + step);
				out += keepStrings ? part : part.replace(/[^\n]/g, " ");
				i += step;
			}
			if (i < source.length) out += source[i++];
		} else if (char === "`") {
			templates.push(0);
			out += char;
			i++;
		} else {
			if (depth > 0) {
				if (char === "{") templates[depth - 1] = (templates[depth - 1] ?? 0) + 1;
				if (char === "}") templates[depth - 1] = (templates[depth - 1] ?? 1) - 1;
			}
			out += char;
			i++;
		}
	}
	return out;
}

/** Whether a `/` after `before` begins a regular expression rather than a division. */
function regexMayStart(before: string): boolean {
	const trimmed = before.trimEnd();
	if (trimmed === "") return true;
	if (/[(,=:[!&|?{};+\-*%<>~^]$/.test(trimmed)) return true;
	return /\b(return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)$/.test(trimmed);
}

const lineOf = (code: string, at: number) => code.slice(0, at).split("\n").length;
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The names of the bindings that reach outside, by kind, from the parsed `wrangler.jsonc`. */
export function outwardBindings(config: unknown): Record<string, string[]> {
	const names: Record<string, string[]> = {};
	if (typeof config !== "object" || config === null) return names;
	for (const [key, value] of Object.entries(config)) {
		const of = OUTWARD_KINDS[key];
		if (of !== undefined) names[key] = of(value);
	}
	return names;
}

/**
 * Rule S7 for the lines the platform writes by itself (#234): a call's own line holds the
 * request's URL, with a mailbox's address and the words of a search in it, and the recipient of
 * each message. So the platform keeps the Worker's own log lines, inside the account, and nothing
 * else: no line for each call, no trace, and no destination outside. It adds the request's URL to
 * the Worker's own lines as well, so the query string is taken out (ADR-0049, decision 10).
 * `observability` is written
 * in one way only, at the top and in an environment that names it.
 */
export function platformLogProblems(config: unknown, where = "wrangler.jsonc"): string[] {
	const { observability, env } = (config ?? {}) as {
		observability?: unknown;
		env?: Record<string, unknown>;
	};
	const problems: string[] = [];
	const top = where === "wrangler.jsonc";
	if (
		(top || observability !== undefined) &&
		JSON.stringify(observability) !==
			'{"redact_query_string":true,"logs":{"enabled":true,"invocation_logs":false}}'
	) {
		problems.push(
			`${where}: \`observability\` must be { "redact_query_string": true, "logs": { "enabled": true, "invocation_logs": false } }: what the platform writes of a request holds addresses and searches (rule S7)`,
		);
	}
	for (const [name, one] of Object.entries(top ? (env ?? {}) : {})) {
		problems.push(...platformLogProblems(one, `wrangler.jsonc, env.${name}`));
	}
	return problems;
}

/** Keys of `wrangler.jsonc` this list does not class, also in each environment. */
export function configProblems(config: unknown, where = "wrangler.jsonc"): string[] {
	if (typeof config !== "object" || config === null) return [`${where}: not an object`];
	const problems: string[] = [];
	for (const [key, value] of Object.entries(config)) {
		if (key in OUTWARD_KINDS) continue;
		if (!LOCAL_KEYS.includes(key)) {
			problems.push(
				`${where}: "${key}" is not named in scripts/checks/outward.ts as outward or local (rule S12)`,
			);
		} else if (key === "env" && typeof value === "object" && value !== null) {
			for (const [name, environment] of Object.entries(value)) {
				problems.push(...configProblems(environment, `${where} env.${name}`));
			}
		}
	}
	return problems;
}

/** The problems of one file, given the names of the outward bindings by kind. */
export function outwardProblems(
	file: string,
	source: string,
	bindings: Record<string, readonly string[]>,
): string[] {
	if (!WORKER_REACHABLE.test(file)) return [];
	const code = codeOf(source);
	const withStrings = codeOf(source, true);
	const problems: string[] = [];
	const at = (index: number) => `${file}:${lineOf(code, index)}`;

	for (const match of code.matchAll(/\bfetch\b/g)) {
		const index = match.index ?? 0;
		const before = code.slice(0, index);
		const after = code.slice(index + "fetch".length);
		const member = /([\w$][\w$.]*)\s*\.\s*$/.exec(before);
		if (member !== null) {
			const receiver = member[1] ?? "";
			if (/^(globalThis|self|window)$/.test(receiver)) {
				problems.push(`${at(index)}: calls the global fetch through ${receiver} (rule S12)`);
			} else if (!INTERNAL.some((one) => one.file === file && one.receiver === receiver)) {
				problems.push(
					`${at(index)}: ${receiver}.fetch is not named in scripts/checks/outward.ts (rule S12)`,
				);
			}
			continue;
		}
		// A method of that name (a handler, a Durable Object's) or the key of one: not a request.
		const lineStart = before.slice(before.lastIndexOf("\n") + 1);
		const defined =
			(/^\s*(?:(?:async|static|public|private|protected|override)\s+)*$/.test(lineStart) &&
				/^\s*\([^)]*\)\s*(?::[^{;]*)?\{/.test(after)) ||
			(/[{,]\s*$/.test(before) && /^\s*:/.test(after));
		if (!defined) problems.push(`${at(index)}: uses the global fetch (rule S12)`);
	}
	for (const match of code.matchAll(/\bnew\s+WebSocket\s*\(/g)) {
		problems.push(`${at(match.index ?? 0)}: opens an outward WebSocket (rule S12)`);
	}
	for (const match of withStrings.matchAll(/["'`]cloudflare:sockets["'`]/g)) {
		problems.push(`${at(match.index ?? 0)}: imports raw sockets (rule S12)`);
	}

	for (const outward of OUTWARD) {
		const allowed = outward.files.includes(file);
		if ("binding" in outward.by) {
			for (const name of bindings[outward.by.binding] ?? []) {
				const word = literal(name);
				const reads = [
					...code.matchAll(new RegExp(`\\.\\s*${word}\\b`, "g")),
					...withStrings.matchAll(new RegExp(`\\[\\s*["'\`]${word}["'\`]\\s*\\]`, "g")),
					...code.matchAll(new RegExp(`\\{[^{}]*\\b${word}\\b[^{}]*\\}\\s*=[^=>]`, "g")),
				];
				if (allowed) continue;
				for (const read of reads) {
					problems.push(
						`${at(read.index ?? 0)}: reads the ${outward.by.binding} binding ${name}; only ${outward.files.join(", ")} may (rule S12)`,
					);
				}
			}
		} else if (!allowed && new RegExp(`\\b${literal(outward.by.imported)}\\b`).test(code)) {
			const index = code.search(new RegExp(`\\b${literal(outward.by.imported)}\\b`));
			problems.push(
				`${at(index)}: ${outward.by.imported} of ${outward.by.from} makes a request; only ${outward.files.join(", ")} may (rule S12)`,
			);
		}
	}
	return problems;
}

export const check: Check = {
	name: "outward",
	run() {
		const config = parseJsonc(read("wrangler.jsonc"));
		const problems = [...configProblems(config), ...platformLogProblems(config)];
		const bindings = outwardBindings(config);
		for (const outward of OUTWARD) {
			if ("binding" in outward.by && (bindings[outward.by.binding] ?? []).length === 0) {
				problems.push(
					`scripts/checks/outward.ts: names the ${outward.by.binding} binding, which wrangler.jsonc does not have`,
				);
			}
			for (const file of outward.files) {
				if (!existsSync(file))
					problems.push(`scripts/checks/outward.ts: names ${file}, which is gone`);
			}
		}
		for (const one of INTERNAL) {
			if (!existsSync(one.file))
				problems.push(`scripts/checks/outward.ts: names ${one.file}, which is gone`);
		}
		for (const file of repoFiles()) {
			if (existsSync(file)) problems.push(...outwardProblems(file, read(file), bindings));
		}
		return problems;
	},
};
