// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * D2, schema first: `pnpm static inputs` finds every entry point of the Worker that takes input
 * and refuses one that does not hand it to a schema (scripts/checks/inputs.ts).
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	check,
	ON_PURPOSE,
	PARSERS,
	parserProblems,
	QUEUES,
	queueProblems,
	readProblems,
	toolProblems,
	unheldReads,
} from "../../scripts/checks/inputs.ts";

const ROUTE = "modules/mail/worker/routes/example.ts";

/** What a route file of the fixtures knows: a schema made with zod and two parsers imported. */
const HEAD = [
	'import { z } from "zod";',
	'import { parseAutoReply, parseRules } from "../../shared/rules-schema";',
	"const Body = z.object({ a: z.string() });",
	"const newEmailEvent = z.strictObject({ id: z.string() });",
];
/** A fixture's source, its own lines after the head. */
const route = (...lines: string[]) => [...HEAD, ...lines].join("\n");
/** The `file:line` of a fixture's own line `n`, counted from 1 after the head. */
const at = (n: number, file = ROUTE) => `${file}:${HEAD.length + n}`;

describe("pnpm static inputs: a request's body", () => {
	it("is held when it is handed straight to a schema or a parser imported from its file", () => {
		const source = route(
			"const parsed = Body.safeParse(await c.req.json().catch(() => null));",
			"const strict = Body.parse(await request.json());",
			"const rules = parseRules(await bodyOf(c.req.raw));",
			"const event = newEmailEvent.safeParse(await request.json().catch(() => null));",
			"const sent = SendEmailRequestSchema.safeParse(await c.req.json());",
		);
		expect(unheldReads(ROUTE, source)).toEqual([]);
	});

	it("is held when it is kept in a constant that the next line hands to a schema", () => {
		const source = route(
			"const body = await bodyOf(c.req.raw);",
			"const parsed = parseAutoReply(body);",
		);
		expect(unheldReads(ROUTE, source)).toEqual([]);
	});

	it("is refused when it is cast, destructured, kept for later or read raw", () => {
		const source = route(
			"const { read, starred } = (await c.req.json()) as { read?: boolean };",
			"const body = (await c.req.json().catch(() => null)) as { folderId?: unknown } | null;",
			"const body: unknown = await c.req.json().catch(() => null);",
			"const later = 1;",
			"const text = await c.req.text();",
			"const form = await c.req.parseBody();",
			"const stream = c.req.raw.body;",
			"const kept = await bodyWithin(c.req.raw, 10);",
		);
		expect(unheldReads(ROUTE, source)).toEqual([at(1), at(2), at(3), at(5), at(6), at(7), at(8)]);
		expect(readProblems(ROUTE, source)[0]).toMatch(/without a schema.*rule D2/);
	});

	it("is refused when a cast takes the place of the parser on the next line", () => {
		const file = "apps/podbay/workers/routes/templates.ts";
		const head = 'import { parseNewTemplate } from "../../shared/templates-schema";';
		const held = [
			head,
			"const body = await bodyOf(c.req.raw);",
			'const template = typeof body === "number" ? body : parseNewTemplate(body);',
		];
		expect(unheldReads(file, held.join("\n"))).toEqual([]);
		const cast = [
			...held.slice(0, 2),
			'const template = typeof body === "number" ? body : (body as NewTemplate);',
		];
		expect(unheldReads(file, cast.join("\n"))).toEqual([`${file}:2`]);
		expect(readProblems(file, cast.join("\n"))[0]).toMatch(/without a schema/);
	});

	it("is not held by a schema two lines on, nor by a function that is not a parser", () => {
		const source = route(
			"const body = await c.req.json();",
			"log(body);",
			"const parsed = Body.safeParse(body);",
			"const other = useIt(await c.req.json());",
			"const text = await c.req.text();",
			"const body = JSON.parse(text);",
		);
		// JSON.parse reads text into anything: it is not a schema.
		expect(unheldReads(ROUTE, source)).toEqual([at(1), at(4), at(5)]);
	});

	it("is not held by a .parse( of a name that is not known as a schema", () => {
		const source = route(
			"const parsed = thing.parse(await c.req.json());",
			"const loose = Body2.safeParse(await c.req.json());",
			"const named = LooseSchema.parse(await c.req.json());",
		);
		// A name that says it is a schema is taken at its word; other names must be made with zod here.
		expect(unheldReads(ROUTE, source)).toEqual([at(1), at(2)]);
	});

	it("is not held by a parser of a listed name defined here or imported from another file", () => {
		const defined = [
			"function parseRules(body: unknown) { return body as Rules; }",
			"const rules = parseRules(await c.req.json());",
		].join("\n");
		expect(unheldReads(ROUTE, defined)).toEqual([`${ROUTE}:2`]);
		const elsewhere = [
			'import { parseRules } from "./my-rules";',
			"const rules = parseRules(await c.req.json());",
		].join("\n");
		expect(unheldReads(ROUTE, elsewhere)).toEqual([`${ROUTE}:2`]);
		const renamed = [
			'import { parseRules as rulesOf } from "../../shared/rules-schema.ts";',
			"const rules = rulesOf(await c.req.json());",
		].join("\n");
		expect(unheldReads(ROUTE, renamed)).toEqual([]);
	});

	it("reads a request by any name a parameter gives it with the type Request", () => {
		const source = [
			"async function handle(incoming: Request, other?: Request) {",
			"\tconst x = (await incoming.json()) as T;",
			"\tconst y = await other.text();",
			"\tconst z = await response.json();",
			"}",
		].join("\n");
		// A response is not a request; this file names none of its requests "response".
		expect(unheldReads(ROUTE, source)).toEqual([`${ROUTE}:2`, `${ROUTE}:3`]);
	});

	it("keeps its line numbers past a comment, and a comment is not a read", () => {
		const source = [
			"/*",
			" * c.req.json() in prose",
			" */",
			"// await c.req.json()",
			"x = (await c.req.json()) as T;",
		];
		expect(unheldReads(ROUTE, source.join("\n"))).toEqual([`${ROUTE}:5`]);
	});

	it("is the reader's own inside the reader that bounds it, and a read at each call", () => {
		const source = [
			"async function bodyOf(request: Request): Promise<unknown> {",
			"\tconst text = await bodyWithin(request, MAX_BODY_BYTES);",
			"\treturn text === null ? null : JSON.parse(text);",
			"}",
			"const loose = await bodyOf(c.req.raw);",
		].join("\n");
		expect(unheldReads("modules/mail/worker/routes/rules.ts", source)).toEqual([
			"modules/mail/worker/routes/rules.ts:5",
		]);
		// Elsewhere a function of that name is no reader of the rule's.
		expect(unheldReads(ROUTE, source)).toHaveLength(3);
	});

	it("is read in the Worker's code only, not in the app or in tests", () => {
		const cast = "const x = (await c.req.json()) as T;";
		expect(unheldReads("apps/podbay/workers/routes/x.ts", cast)).toHaveLength(1);
		expect(unheldReads("modules/mail/worker/x.ts", cast)).toHaveLength(1);
		expect(unheldReads("apps/podbay/app/x.ts", cast)).toEqual([]);
		expect(unheldReads("test/workerd/x.test.ts", cast)).toEqual([]);
	});

	it("kept on purpose only in the number its reason names", () => {
		const [file, kept] = Object.entries(ON_PURPOSE)[0] ?? ["", { reads: 0 }];
		const raw = "const stream = c.req.raw.body;";
		expect(readProblems(file, Array(kept.reads).fill(raw).join("\n"))).toEqual([]);
		const more = Array(kept.reads + 1)
			.fill(raw)
			.join("\n");
		expect(readProblems(file, more)[0]).toMatch(/ON_PURPOSE keeps/);
	});

	it("is kept on purpose only for a draft's file, streamed and never parsed", () => {
		expect(Object.keys(ON_PURPOSE)).toEqual(["modules/mail/worker/routes/drafts.ts"]);
	});
});

describe("pnpm static inputs: the parsers and the tools", () => {
	it("refuses a parser that is missing or calls no schema", () => {
		const name = Object.keys(PARSERS)[0] ?? "";
		const file = PARSERS[name] ?? "";
		const sources: Record<string, string> = {
			[file]: `export function ${name}(body: unknown) {\n\treturn body as never;\n}\n`,
		};
		const problems = parserProblems((f) => sources[f] ?? null);
		expect(problems).toContain(`${file}: ${name} does not call a schema's safeParse`);
		expect(problems.some((p) => p.includes("is not defined"))).toBe(true);
	});

	it("finds every parser it names where it names it", () => {
		expect(parserProblems((f) => (existsSync(f) ? readFileSync(f, "utf8") : null))).toEqual([]);
	});

	it("refuses an MCP tool with input and no inputSchema, and takes one whose handler takes nothing", () => {
		const file = "modules/mail/worker/mcp/server.ts";
		const source = [
			'server.registerTool("list_mailboxes", { description: "List" }, async () => answer([]));',
			'server.registerTool("get_email", { description: "Read", inputSchema: z.object({}) }, async ({ id }) => id);',
			'server.registerTool("loose", { description: "Read" }, async ({ id }) => { const f = async () => 1; });',
		].join("\n");
		expect(toolProblems(file, source)).toEqual([
			`${file}: MCP tool "loose" takes input without an inputSchema (rule D2)`,
		]);
	});

	it("refuses an assistant's tool without an inputSchema", () => {
		const file = "modules/mail/worker/agent/tools.ts";
		const source = [
			"list_labels: tool({ description: 'x', inputSchema: z.object({}), execute: async () => 1 }),",
			"get_email: tool({ description: 'x', execute: async ({ id }) => id }),",
		].join("\n");
		expect(toolProblems(file, source)).toEqual([
			`${file}: the assistant's tool "get_email" has no inputSchema (rule D2)`,
		]);
	});
});

describe("pnpm static inputs: the queues the Worker consumes (ADR-0030)", () => {
	const inbound = QUEUES["podbay-inbound"];
	const wrangler = (...names: string[]) =>
		`{ // the deployer's names\n "queues": { "consumers": [${names.map((name) => `{ "queue": "${name}" }`).join(", ")}] } }`;
	const SCHEMA = [
		'import { z } from "zod";',
		"export const ArrivalPointerSchema = z.strictObject({ v: z.literal(1) });",
		"export function parseArrivalPointer(body: unknown) {",
		"\tconst parsed = ArrivalPointerSchema.safeParse(body);",
		"\treturn parsed.success ? parsed.data : null;",
		"}",
	].join("\n");
	const CONSUMER = [
		'import { parseArrivalPointer } from "./lib/inbound-pointer";',
		"export async function consume(messages) {",
		"\tfor (const message of messages) {",
		"\t\tconst pointer = parseArrivalPointer(message.body);",
		"\t}",
		"}",
	].join("\n");
	const ENTRY =
		"export default { async queue(batch, env, ctx) { await consume(batch.messages); } };";
	const files =
		(over: Record<string, string | null> = {}) =>
		(file: string): string | null => {
			if (file in over) return over[file] ?? null;
			if (file === inbound?.schema) return SCHEMA;
			if (file === inbound?.consumer) return CONSUMER;
			if (file === "apps/podbay/workers/app.ts") return ENTRY;
			return null;
		};

	it("knows the inbound queue: its consumer, the name of a message there, its parser and schema", () => {
		expect(QUEUES).toEqual({
			"podbay-inbound": {
				consumer: "modules/mail/worker/filing.ts",
				message: "message",
				parser: "parseArrivalPointer",
				schema: "modules/mail/worker/lib/inbound-pointer.ts",
			},
		});
	});

	it("passes a consumer that hands every body to the parser, which holds it to a schema", () => {
		expect(queueProblems(wrangler("podbay-inbound"), files())).toEqual([]);
	});

	it("refuses a queue it does not know, and knows none that is not consumed", () => {
		expect(queueProblems(wrangler("podbay-inbound", "other"), files())).toEqual([
			'wrangler.jsonc consumes the queue "other": its messages need a schema, and QUEUES in scripts/checks/inputs.ts its consumer (rule D2)',
		]);
		expect(queueProblems('{ "name": "podbay" }', files())).toEqual([
			'QUEUES names "podbay-inbound", which wrangler.jsonc does not consume',
		]);
	});

	it("refuses a body used as it came, a parser from elsewhere, and a parser without a schema", () => {
		const raw = CONSUMER.replace(
			"const pointer = parseArrivalPointer(message.body);",
			"const pointer = parseArrivalPointer(message.body);\n\t\tconst kind = message.body.kind;",
		);
		expect(
			queueProblems(wrangler("podbay-inbound"), files({ [inbound?.consumer ?? ""]: raw })),
		).toEqual([
			`${inbound?.consumer}: 1 of 2 reads of message.body are not handed to parseArrivalPointer (rule D2)`,
		]);
		const elsewhere = CONSUMER.replace("./lib/inbound-pointer", "./lib/other");
		expect(
			queueProblems(wrangler("podbay-inbound"), files({ [inbound?.consumer ?? ""]: elsewhere })),
		).toEqual([
			`${inbound?.consumer}: does not import parseArrivalPointer from ${inbound?.schema}`,
		]);
		const trusting = SCHEMA.replace(
			"ArrivalPointerSchema.safeParse(body)",
			"{ success: true, data: body }",
		);
		expect(
			queueProblems(wrangler("podbay-inbound"), files({ [inbound?.schema ?? ""]: trusting })),
		).toEqual([`${inbound?.schema}: parseArrivalPointer does not call a schema's safeParse`]);
	});

	it("refuses a queue handler that reads a body itself", () => {
		const reading =
			"export default { async queue(batch) { const kind = batch.messages[0].body.kind; } };";
		expect(
			queueProblems(wrangler("podbay-inbound"), files({ "apps/podbay/workers/app.ts": reading })),
		).toEqual([
			"apps/podbay/workers/app.ts: the queue handler reads a message's body; only its consumer may",
		]);
	});
});

describe("pnpm static inputs on this repository", () => {
	it("passes", async () => {
		expect(await check.run()).toEqual([]);
	});
});
