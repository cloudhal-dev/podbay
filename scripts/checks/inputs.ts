/**
 * D2: schema first. What crosses into the Worker is read through a schema before the code uses
 * it. This check finds the reads of a request's body in the Worker's code and fails on one that
 * is not handed to a schema:
 *
 * - every read of a request's body (`c.req.json()`, `c.req.text()` and the rest; `.json()`,
 *   `.text()`, `.formData()`, `.arrayBuffer()`, `.blob()` and `.body` of `request`, `req`, `raw`
 *   or of any name the file types `Request`; and the readers that bound a body, `READERS`) is
 *   handed to a schema's `safeParse` or `parse`, or to a parser of `PARSERS`, in the same
 *   expression, or is put in a constant that the next line hands to one. A schema is a name that
 *   ends in `Schema` or that the file makes with zod (`const X = z.…`); a parser counts only where
 *   it is imported from the one file `PARSERS` gives it. A cast, a destructuring or a read used as
 *   it came is refused. A read kept as it is on purpose is in `ON_PURPOSE` with its reason and
 *   its count;
 * - every parser of `PARSERS` exists where it says and calls a schema's `safeParse`;
 * - every MCP tool (`registerTool`) has an `inputSchema` or a handler that takes nothing, and
 *   every tool of the assistant (`tool({`) has an `inputSchema`;
 * - every queue `wrangler.jsonc` makes the Worker consume is in `QUEUES` (ADR-0030), with the one
 *   file that reads its messages and the parser each message's body is handed to there, in the
 *   same expression; the parser calls a schema's `safeParse`; and the Worker's `queue` handler
 *   reads no body itself.
 *
 * What it does not see (docs/status.md): a body read under a name it does not know (a request
 * that is not typed `Request`, a reader not in `READERS`); that the parser the next line calls
 * gets the read value and that its answer is used, since the next-line rule proves only the call;
 * whether a name ending in `Schema` is one; code in `apps/podbay/shared/` and the packages but
 * `auth`; tools written in another shape; Podbay's Better Auth hooks, which cast `ctx.body`
 * (`packages/auth/options.ts`, `packages/auth/used-codes.ts`); the assistant's chat messages on
 * its WebSocket and the MCP JSON-RPC body, which their SDKs read. Nor that a schema is shared
 * with the app, that a Durable Object's methods check what the Worker hands them, or the query of
 * a URL.
 */
import { existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { parseJsonc } from "./ledger.ts";
import { type Check, read, repoFiles } from "./lib.ts";

/**
 * The Worker's own code: the shell's, sign-in and access (`packages/auth`, ADR-0018 step 2.5)
 * and every module's Worker side. Tests are not here.
 */
const WORKER = /^(apps\/[^/]+\/workers|packages\/auth|modules\/[^/]+\/worker)\/.*\.ts$/;

/**
 * The functions that read a body within a limit and give it back unparsed. A read inside one
 * is the reader's own; what it gives back is a read, and each call must be held.
 */
export const READERS: Readonly<Record<string, readonly string[]>> = {
	bodyWithin: ["modules/mail/worker/lib/body.ts"],
	bodyOf: [
		"modules/mail/worker/routes/rules.ts",
		"apps/podbay/workers/routes/templates.ts",
		"apps/podbay/workers/routes/choices.ts",
	],
};

/**
 * Functions that take a body as `unknown` and hold it to a schema, and the one file each is
 * defined in. A call counts only where the name is imported from that file: a function of the
 * same name defined or imported elsewhere is not one of these.
 */
export const PARSERS: Readonly<Record<string, string>> = {
	parseRules: "modules/mail/shared/rules-schema.ts",
	parseSender: "modules/mail/shared/rules-schema.ts",
	parseImageSender: "modules/mail/shared/rules-schema.ts",
	parseTrustedSender: "modules/mail/shared/rules-schema.ts",
	parseAutoReply: "modules/mail/shared/rules-schema.ts",
	readAuditQuery: "apps/podbay/workers/lib/audit.ts",
	parseChange: "apps/podbay/shared/choices-schema.ts",
	parseNewTemplate: "apps/podbay/shared/templates-schema.ts",
	parseTemplateChange: "apps/podbay/shared/templates-schema.ts",
};

/** Reads that are not handed to a schema at once, file by file, with how many and why. */
export const ON_PURPOSE: Readonly<Record<string, { reads: number; reason: string }>> = {
	"modules/mail/worker/routes/drafts.ts": {
		reads: 1,
		reason:
			"a draft's file: the bytes stream into the bucket at exactly the size its declaration gave, which DeclareBody held; they are never parsed",
	},
};

/** The names a request goes by in the Worker's code, besides a parameter typed `Request`. */
const REQUEST_NAMES = ["request", "req", "raw"];

/** Comments are prose about the rule, not code that breaks it. Lines keep their numbers. */
function withoutComments(source: string): string {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ""))
		.replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

const anyOf = (names: Iterable<string>): string => {
	const list = [...new Set(names)];
	return list.length === 0 ? "(?!)" : `(?:${list.join("|")})`;
};

/** A read of a request's body in a file whose requests go by `names`. */
export function readPattern(names: Iterable<string>): RegExp {
	const request = anyOf(names);
	return new RegExp(
		`\\.req\\.(?:json|text|parseBody|formData|arrayBuffer|blob)\\(|\\b${request}\\.(?:json|text|formData|arrayBuffer|blob)\\(|\\b${request}\\.body\\b|\\b${anyOf(Object.keys(READERS))}\\(`,
	);
}

/** What a file knows about its input: the names of its requests, schemas and parsers. */
export function namesIn(file: string, code: string) {
	const requests = new Set(REQUEST_NAMES);
	for (const match of code.matchAll(/\b(\w+)\s*\??:\s*Request\b/g)) requests.add(match[1] ?? "");
	// A schema is a name that says so, or one this file makes with zod.
	const schemas = new Set<string>();
	for (const match of code.matchAll(/\b(\w*Schema)\b/g)) schemas.add(match[1] ?? "");
	for (const match of code.matchAll(/\b(?:const|let)\s+(\w+)\s*(?::[^=]+)?=\s*z\s*\./g)) {
		schemas.add(match[1] ?? "");
	}
	// A parser is a name imported from the file `PARSERS` gives it, under whatever local name.
	const parsers = new Set<string>();
	for (const match of code.matchAll(
		/\bimport\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g,
	)) {
		const spec = match[2] ?? "";
		if (!spec.startsWith(".")) continue;
		const resolved = normalize(join(dirname(file), spec)).replace(/(?:\.ts)?$/, ".ts");
		for (const part of (match[1] ?? "").split(",")) {
			const [imported = "", local = imported] = part
				.replace(/^\s*type\s+/, "")
				.trim()
				.split(/\s+as\s+/);
			if (PARSERS[imported] === resolved) parsers.add(local.trim());
		}
	}
	return { requests, schemas, parsers };
}

const KEPT = /^\s*(?:const|let)\s+(\w+)\s*(?::[^=]+)?=\s*await\s/;

/** The lines that are the body of a reader's own definition in this file. */
function readerLines(file: string, lines: string[]): Set<number> {
	const own = new Set<number>();
	for (const [name, homes] of Object.entries(READERS)) {
		if (!homes.includes(file)) continue;
		const start = lines.findIndex((line) => new RegExp(`\\bfunction\\s+${name}\\s*\\(`).test(line));
		if (start === -1) continue;
		for (let i = start; i < lines.length; i++) {
			own.add(i);
			if (i > start && /^\}/.test(lines[i] ?? "")) break;
		}
	}
	return own;
}

/** Every read of a body in one file of the Worker that no schema holds, as `file:line`. */
export function unheldReads(file: string, source: string): string[] {
	if (!WORKER.test(file)) return [];
	const code = withoutComments(source);
	const lines = code.split("\n");
	const { requests, schemas, parsers } = namesIn(file, code);
	const read = readPattern(requests);
	const hold = `(?:\\b${anyOf(schemas)}\\.(?:safeParse|parse)|\\b${anyOf(parsers)})\\(`;
	const heldAtOnce = new RegExp(`${hold}\\s*await\\s+[\\w.]*?(?:${read.source})`);
	const own = readerLines(file, lines);
	const unheld: string[] = [];
	for (const [i, line] of lines.entries()) {
		if (own.has(i) || !read.test(line)) continue;
		if (heldAtOnce.test(line)) continue;
		const kept = KEPT.exec(line)?.[1];
		const next = lines[i + 1] ?? "";
		if (kept !== undefined && new RegExp(`${hold}\\s*${kept}\\b`).test(next)) continue;
		unheld.push(`${file}:${i + 1}`);
	}
	return unheld;
}

/** The problems of the reads in one file, against what `ON_PURPOSE` keeps there. */
export function readProblems(file: string, source: string): string[] {
	const unheld = unheldReads(file, source);
	const kept = ON_PURPOSE[file];
	if (kept === undefined) {
		return unheld.map(
			(at) => `${at}: a request's body is used without a schema; hand it to one (rule D2)`,
		);
	}
	if (unheld.length !== kept.reads) {
		return [
			`${file}: ${unheld.length} reads of a body without a schema, ON_PURPOSE keeps ${kept.reads} (${unheld.join(", ") || "none"})`,
		];
	}
	return [];
}

/** Each parser of `PARSERS` is defined where it says, and holds its input to a schema. */
export function parserProblems(sourceOf: (file: string) => string | null): string[] {
	const problems: string[] = [];
	for (const [name, file] of Object.entries(PARSERS)) {
		const source = sourceOf(file);
		const at = source === null ? -1 : source.search(new RegExp(`\\bfunction\\s+${name}\\s*\\(`));
		if (source === null || at === -1) {
			problems.push(`${name} is not defined in ${file}; PARSERS names it there`);
			continue;
		}
		const end = source.indexOf("\n}", at);
		if (!/\.safeParse\(/.test(source.slice(at, end === -1 ? undefined : end))) {
			problems.push(`${file}: ${name} does not call a schema's safeParse`);
		}
	}
	return problems;
}

/** Every tool of MCP and of the assistant takes its input through a schema. */
export function toolProblems(file: string, source: string): string[] {
	if (!WORKER.test(file)) return [];
	const code = withoutComments(source);
	const problems: string[] = [];
	const starts = [...code.matchAll(/\bregisterTool\(|\btool\(\{/g)].map((m) => m.index);
	for (const [n, at] of starts.entries()) {
		const part = code.slice(at, starts[n + 1] ?? code.length);
		if (part.startsWith("registerTool")) {
			const name = /^registerTool\(\s*"([^"]*)"/.exec(part)?.[1] ?? "?";
			const handler = part.search(/\basync\b/);
			const config = handler === -1 ? part : part.slice(0, handler);
			const takesNothing = handler !== -1 && /^async\s*\(\s*\)/.test(part.slice(handler));
			if (!/\binputSchema\s*:/.test(config) && !takesNothing) {
				problems.push(`${file}: MCP tool "${name}" takes input without an inputSchema (rule D2)`);
			}
		} else {
			const name = /(\w+)\s*:\s*$/.exec(code.slice(Math.max(0, at - 80), at))?.[1] ?? "?";
			const execute = part.search(/\bexecute\b/);
			if (!/\binputSchema\s*:/.test(execute === -1 ? part : part.slice(0, execute))) {
				problems.push(`${file}: the assistant's tool "${name}" has no inputSchema (rule D2)`);
			}
		}
	}
	return problems;
}

/**
 * The queues the Worker consumes, by the name `wrangler.jsonc` gives each (ADR-0030): the one
 * file that reads their messages, the name a message goes by there, and the parser each body is
 * handed to, with the file the parser is defined in. A queue's message is read nowhere else.
 */
export const QUEUES: Readonly<
	Record<string, { consumer: string; message: string; parser: string; schema: string }>
> = {
	"podbay-inbound": {
		consumer: "modules/mail/worker/filing.ts",
		message: "message",
		parser: "parseArrivalPointer",
		schema: "modules/mail/worker/lib/inbound-pointer.ts",
	},
};

/** The Worker's entry, whose `queue` handler hands the batch on and reads no body. */
const ENTRY = "apps/podbay/workers/app.ts";

/** The names of the queues `wrangler.jsonc` makes this Worker consume. */
export function consumedQueues(wrangler: string): string[] {
	const config = parseJsonc(wrangler) as { queues?: { consumers?: { queue?: unknown }[] } };
	return (config.queues?.consumers ?? []).map((one) => String(one.queue));
}

/**
 * Every queue the Worker consumes is in `QUEUES`, and every entry is consumed; each consumer
 * imports its parser from its schema's file, hands every body of a message to it in the same
 * expression, and reads one at least; the parser calls a schema's `safeParse`; and the entry's
 * `queue` handler reads no body itself.
 */
export function queueProblems(
	wrangler: string,
	sourceOf: (file: string) => string | null,
): string[] {
	const problems: string[] = [];
	const consumed = consumedQueues(wrangler);
	for (const name of consumed) {
		if (QUEUES[name] === undefined) {
			problems.push(
				`wrangler.jsonc consumes the queue "${name}": its messages need a schema, and QUEUES in scripts/checks/inputs.ts its consumer (rule D2)`,
			);
		}
	}
	for (const [name, queue] of Object.entries(QUEUES)) {
		if (!consumed.includes(name)) {
			problems.push(`QUEUES names "${name}", which wrangler.jsonc does not consume`);
			continue;
		}
		const schema = sourceOf(queue.schema);
		const at = schema?.search(new RegExp(`\\bfunction\\s+${queue.parser}\\s*\\(`)) ?? -1;
		const end = schema === null || schema === undefined ? -1 : schema.indexOf("\n}", at);
		if (schema === null || at === -1) {
			problems.push(`${queue.parser} is not defined in ${queue.schema}; QUEUES names it there`);
		} else if (!/\.safeParse\(/.test(schema.slice(at, end === -1 ? undefined : end))) {
			problems.push(`${queue.schema}: ${queue.parser} does not call a schema's safeParse`);
		}
		const source = sourceOf(queue.consumer);
		if (source === null) {
			problems.push(`${queue.consumer} is missing: QUEUES names it the consumer of "${name}"`);
			continue;
		}
		const code = withoutComments(source);
		const fromSchema = new RegExp(
			`import\\s*\\{[^}]*\\b${queue.parser}\\b[^}]*\\}\\s*from\\s*["'][^"']*${queue.schema
				.replace(/^.*\//, "")
				.replace(/\.ts$/, "")}(?:\\.ts)?["']`,
		);
		if (!fromSchema.test(code)) {
			problems.push(`${queue.consumer}: does not import ${queue.parser} from ${queue.schema}`);
		}
		const reads = code.match(new RegExp(`\\b${queue.message}\\.body\\b`, "g"))?.length ?? 0;
		const held =
			code.match(new RegExp(`\\b${queue.parser}\\(\\s*${queue.message}\\.body\\s*\\)`, "g"))
				?.length ?? 0;
		if (reads === 0) {
			problems.push(`${queue.consumer}: reads no ${queue.message}.body; QUEUES names it there`);
		} else if (held !== reads) {
			problems.push(
				`${queue.consumer}: ${reads - held} of ${reads} reads of ${queue.message}.body are not handed to ${queue.parser} (rule D2)`,
			);
		}
	}
	const entry = sourceOf(ENTRY);
	const handler = entry === null ? -1 : withoutComments(entry).search(/\basync\s+queue\s*\(/);
	if (entry !== null && handler !== -1 && /\.body\b/.test(withoutComments(entry).slice(handler))) {
		problems.push(`${ENTRY}: the queue handler reads a message's body; only its consumer may`);
	}
	return problems;
}

export const check: Check = {
	name: "inputs",
	run() {
		const problems: string[] = [];
		const files = repoFiles().filter((file) => WORKER.test(file) && existsSync(file));
		for (const file of files) {
			const source = read(file);
			problems.push(...readProblems(file, source), ...toolProblems(file, source));
		}
		for (const file of Object.keys(ON_PURPOSE)) {
			if (!files.includes(file)) problems.push(`${file} is in ON_PURPOSE and does not exist`);
		}
		problems.push(...parserProblems((file) => (existsSync(file) ? read(file) : null)));
		problems.push(
			...queueProblems(read("wrangler.jsonc"), (file) => (existsSync(file) ? read(file) : null)),
		);
		return problems;
	},
};

if (import.meta.url === `file://${process.argv[1]}`) {
	const problems = await check.run();
	for (const p of problems) process.stderr.write(`inputs: ${p}\n`);
	process.exitCode = problems.length === 0 ? 0 : 1;
}
