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
	queueProblems,
	readProblems,
	toolProblems,
	unheldReads,
} from "../../scripts/checks/inputs.ts";

const ROUTE = "modules/mail/worker/routes/example.ts";

describe("pnpm static inputs: a request's body", () => {
	it("is held when it is handed straight to a schema or a named parser", () => {
		const source = [
			"const parsed = Body.safeParse(await c.req.json().catch(() => null));",
			"const strict = Body.parse(await request.json());",
			"const rules = parseRules(await bodyOf(c.req.raw));",
			"const event = newEmailEvent.safeParse(await request.json().catch(() => null));",
		].join("\n");
		expect(unheldReads(ROUTE, source)).toEqual([]);
	});

	it("is held when it is kept in a constant that the next line hands to a schema", () => {
		const source = [
			"const body = await bodyOf(c.req.raw);",
			"const parsed = parseAutoReply(body);",
		];
		expect(unheldReads(ROUTE, source.join("\n"))).toEqual([]);
	});

	it("is refused when it is cast, destructured, kept for later or read raw", () => {
		const source = [
			"const { read, starred } = (await c.req.json()) as { read?: boolean };",
			"const body = (await c.req.json().catch(() => null)) as { folderId?: unknown } | null;",
			"const body: unknown = await c.req.json().catch(() => null);",
			"const later = 1;",
			"const text = await c.req.text();",
			"const form = await c.req.parseBody();",
			"const stream = c.req.raw.body;",
			"const kept = await bodyWithin(c.req.raw, 10);",
		].join("\n");
		expect(unheldReads(ROUTE, source)).toEqual([
			`${ROUTE}:1`,
			`${ROUTE}:2`,
			`${ROUTE}:3`,
			`${ROUTE}:5`,
			`${ROUTE}:6`,
			`${ROUTE}:7`,
			`${ROUTE}:8`,
		]);
		expect(readProblems(ROUTE, source)[0]).toMatch(/without a schema.*rule D2/);
	});

	it("is not held by a schema two lines on, nor by a function that is not a parser", () => {
		const source = [
			"const body = await c.req.json();",
			"log(body);",
			"const parsed = Body.safeParse(body);",
			"const other = useIt(await c.req.json());",
			"const text = await c.req.text();",
			"const body = JSON.parse(text);",
		].join("\n");
		// JSON.parse reads text into anything: it is not a schema.
		expect(unheldReads(ROUTE, source)).toEqual([`${ROUTE}:1`, `${ROUTE}:4`, `${ROUTE}:5`]);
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
		expect(unheldReads("workers/routes/x.ts", cast)).toHaveLength(1);
		expect(unheldReads("modules/mail/worker/x.ts", cast)).toHaveLength(1);
		expect(unheldReads("app/x.ts", cast)).toEqual([]);
		expect(unheldReads("test/workerd/x.test.ts", cast)).toEqual([]);
	});

	it("kept on purpose only in the number its reason names", () => {
		const [file, kept] = Object.entries(ON_PURPOSE)[0] ?? ["", { reads: 0 }];
		const raw = "const stream = c.req.raw.body;";
		expect(readProblems(file, Array(kept.reads).fill(raw).join("\n"))).toEqual([]);
		expect(
			readProblems(
				file,
				Array(kept.reads + 1)
					.fill(raw)
					.join("\n"),
			)[0],
		).toMatch(/ON_PURPOSE keeps/);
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

	it("refuses a queue until its messages have a schema", () => {
		expect(queueProblems('{ "name": "podbay" }')).toEqual([]);
		expect(queueProblems('{ // "queues": []\n "name": "podbay" }')).toEqual([]);
		expect(queueProblems('{ "queues": { "consumers": [] } }')).toHaveLength(1);
	});
});

describe("pnpm static inputs on this repository", () => {
	it("passes", async () => {
		expect(await check.run()).toEqual([]);
	});
});
