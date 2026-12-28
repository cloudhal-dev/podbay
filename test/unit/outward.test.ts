/**
 * Tier 0: outward requests are constrained (rule S12; boundary B10). Every request the Worker can
 * make off the machine is named in one list (`scripts/checks/outward.ts`), and `pnpm static
 * outward` refuses any other in code the Worker can reach.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseJsonc } from "../../scripts/checks/ledger.ts";
import { repoFiles } from "../../scripts/checks/lib.ts";
import {
	configProblems,
	INTERNAL,
	OUTWARD,
	outwardBindings,
	outwardProblems,
	platformLogProblems,
} from "../../scripts/checks/outward.ts";

const config = parseJsonc(readFileSync("wrangler.jsonc", "utf8"));
const bindings = outwardBindings(config);
const elsewhere = "modules/mail/worker/lib/elsewhere.ts";
const problems = (source: string, file = elsewhere) => outwardProblems(file, source, bindings);

describe("the list of outward requests", () => {
	it("names three, each with the only files that may make it, and changes on purpose", () => {
		expect(OUTWARD.map((one) => ({ by: one.by, files: one.files }))).toEqual([
			{ by: { binding: "send_email" }, files: ["modules/mail/worker/durableObject/leaving.ts"] },
			{
				by: { binding: "ai" },
				files: [
					"modules/mail/worker/agent/index.ts",
					"modules/mail/worker/agent/auto-draft.ts",
					"modules/mail/worker/lib/tools.ts",
				],
			},
			{
				by: { imported: "createRemoteJWKSet", from: "jose" },
				files: ["apps/podbay/workers/app.ts"],
			},
		]);
		expect(INTERNAL.map((one) => `${one.file} ${one.receiver}`)).toEqual([
			"apps/podbay/workers/app.ts app",
			"modules/mail/worker/filing.ts agent",
			"modules/mail/worker/routes/live.ts c.var.mailboxStub",
		]);
		// The outward bindings are read from the configuration, by the names it gives them.
		expect(bindings).toEqual({ send_email: ["EMAIL"], ai: ["AI"] });
	});

	it("passes for the code and the configuration as they are", () => {
		expect(configProblems(config)).toEqual([]);
		const found = repoFiles()
			.filter((file) => /\.(ts|tsx)$/.test(file))
			.flatMap((file) => {
				try {
					return outwardProblems(file, readFileSync(file, "utf8"), bindings);
				} catch {
					return [];
				}
			});
		expect(found).toEqual([]);
	});
});

describe("the check refuses a new outward request", () => {
	it.each([
		["a call of the global fetch", `const res = await fetch("https://elsewhere.test/");`],
		["the global fetch in a template", "const text = `$" + "{await fetch(url)}`;"],
		[
			"the global fetch after a pattern that holds a backtick",
			"const tick = /`/g;\nawait fetch(url);",
		],
		["the global fetch through globalThis", "await globalThis.fetch(url);"],
		["the global fetch through self", "await self.fetch(url);"],
		["the global fetch passed on", "const get = fetch;\nawait get(url);"],
		["the global fetch handed to a library", "makeClient({ fetch, base: url });"],
		["a service binding's fetch", "await c.env.ELSEWHERE.fetch(request);"],
		["an internal fetch in a file not named for it", "await c.var.mailboxStub.fetch(request);"],
		["an outward WebSocket", `const ws = new WebSocket("wss://elsewhere.test/");`],
		["raw sockets", `import { connect } from "cloudflare:sockets";`],
		["the model binding read elsewhere", "await env.AI.run(model, input);"],
		["the model binding taken apart", "const { AI } = env;\nawait AI.run(model, input);"],
		["the model binding by its name in brackets", `await env["AI"].run(model, input);`],
		["the send binding read elsewhere", "await c.env.EMAIL.send(message);"],
		["a library's request elsewhere", "const keys = createRemoteJWKSet(new URL(url));"],
	])("%s", (_what, source) => {
		expect(problems(source).length).toBeGreaterThanOrEqual(1);
	});

	it("in every part of the code the Worker can reach", () => {
		for (const file of [
			"apps/podbay/workers/routes/elsewhere.ts",
			"apps/podbay/shared/elsewhere.ts",
			"packages/platform/elsewhere.ts",
			"modules/mail/shared/elsewhere.ts",
			"modules/mail/worker/durableObject/leaving.ts",
			"modules/other/worker/index.ts",
		]) {
			expect(problems("await fetch(url);", file), file).toHaveLength(1);
		}
		// A package only the app runs is the browser's, which the imports check keeps from the Worker.
		expect(problems("await fetch(url);", "packages/client/requests.ts")).toEqual([]);
		// The file that may read the model binding may not read the send binding, and so on.
		expect(problems("await env.EMAIL.send(m);", "modules/mail/worker/lib/tools.ts")).toHaveLength(
			1,
		);
		expect(
			problems("await env.AI.run(m, i);", "modules/mail/worker/durableObject/leaving.ts"),
		).toHaveLength(1);
	});

	it("and a kind of binding the list does not class", () => {
		const withService = { ...(config as object), services: [{ binding: "ELSEWHERE" }] };
		expect(configProblems(withService)).toHaveLength(1);
		expect(configProblems({ ...(config as object), browser: { binding: "B" } })).toHaveLength(1);
		expect(
			configProblems({ ...(config as object), env: { production: { hyperdrive: [] } } }),
		).toHaveLength(1);
	});
});

describe("the platform keeps the Worker's own log lines and nothing else (rule S7)", () => {
	const own = {
		redact_query_string: true,
		logs: { enabled: true, invocation_logs: false },
	};

	it("in the configuration, and in an environment that says nothing of its own", () => {
		expect(platformLogProblems(config)).toEqual([]);
		expect(
			platformLogProblems({ observability: own, env: { a: {}, b: { observability: own } } }),
		).toEqual([]);
	});

	it.each([
		["not said", undefined],
		["the platform's line for each call, by default", { enabled: true }],
		["query strings kept", { logs: { enabled: true, invocation_logs: false } }],
		[
			"query strings kept, said",
			{ redact_query_string: false, logs: { enabled: true, invocation_logs: false } },
		],
		["the same, said", { logs: { enabled: true, invocation_logs: true } }],
		["traces", { ...own, traces: { enabled: true } }],
		["a destination outside", { logs: { ...own.logs, destinations: ["elsewhere"] } }],
	])("refuses %s", (_name, observability) => {
		expect(platformLogProblems({ observability })).toHaveLength(1);
		if (observability !== undefined) {
			expect(
				platformLogProblems({ observability: own, env: { a: { observability } } }),
			).toHaveLength(1);
		}
	});
});

describe("the check leaves alone", () => {
	it("what only talks about a request", () => {
		expect(problems("// never call fetch(url) here\n/* env.AI.run() */")).toEqual([]);
		expect(problems(`const words = "Called get_email to fetch the thread.";`)).toEqual([]);
		expect(problems("const words = `await fetch(url) is refused`;")).toEqual([]);
		expect(problems(`const quote = /["'\`]fetch\\(/g;\nconst x = "a";`)).toEqual([]);
	});

	it("a method or a handler named fetch, and what it names for that file", () => {
		expect(problems("class A {\n\tasync fetch(request: Request) {\n\t\treturn x;\n\t}\n}")).toEqual(
			[],
		);
		expect(
			problems("export default { fetch: app.fetch, email };", "apps/podbay/workers/app.ts"),
		).toEqual([]);
		expect(
			problems("agent\n\t\t\t.fetch(new Request(url))", "modules/mail/worker/filing.ts"),
		).toEqual([]);
		expect(
			problems(
				"const ai = createAI({ binding: this.env.AI });",
				"modules/mail/worker/agent/index.ts",
			),
		).toEqual([]);
	});

	it("code the Worker does not run", () => {
		for (const file of [
			"apps/podbay/app/lib/api.ts",
			"modules/mail/app/index.ts",
			"test/unit/x.test.ts",
			"scripts/pins.ts",
		]) {
			expect(problems("await fetch(url);", file), file).toEqual([]);
		}
	});
});
