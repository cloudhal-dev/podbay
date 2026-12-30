/**
 * Tier 3, with the assistant and MCP switched on: they get nothing of a mailbox's rules
 * (ADR-0008; rule S9; boundary B5). The record gives the rules and the automatic reply to
 * people, by routes with rights and fresh proof, and says nothing of a tool, so no tool has
 * them:
 *
 * - no tool reads, makes or changes a filter, a blocked sender or the automatic reply. The
 *   tool lists are the ones they were;
 * - the environment the tools run with cannot reach the methods of the mailbox that hold the
 *   rules, nor the ones by which mail arrives: filing an arrival is what the automatic reply
 *   answers, so a tool that could file one could make the mailbox send;
 * - nor the addresses whose remote images are shown (ADR-0021, decision 12), nor the trusted
 *   senders and what the platform proved about a message's sender (ADR-0035, decision 10);
 * - a program's key opens none of the twelve routes.
 *
 * No test here calls a model, and the send binding is the test's own.
 */
import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import type { Env } from "../../apps/podbay/workers/types.ts";
import { MCP_TOOLS } from "../../modules/mail/shared/mcp-tools.ts";
import {
	AGENT_TOOL_NAMES,
	AgentSendRefused,
	RULE_METHODS,
	withoutSend,
} from "../../modules/mail/worker/agent/tools.ts";
import { getMailboxStub } from "../../modules/mail/worker/lib/email-helpers.ts";
import { MCP_TOOL_NAMES } from "../../modules/mail/worker/mcp/server.ts";
import {
	Browser,
	byId,
	createMailbox,
	json,
	mailboxName,
	migrate,
	ORIGIN,
	setupOwner,
} from "../workerd/helpers.ts";
import { type FakeSender, fakeSender, inMailbox, letLeave } from "../workerd/sending-helpers.ts";

const MAILBOX = "ruled@example.com";
const M = `/api/v1/mailboxes/{${MAILBOX}}`;
const ABOUT_RULES = /rule|filter|block|trust|proven|auto.?reply|vacation|away|respond/i;

const owner = new Browser();
let token = "";
let fake: FakeSender;

type Handle = Record<string, (...args: unknown[]) => Promise<unknown>>;

const REPLY = {
	isEnabled: true,
	fromDate: null,
	toDate: null,
	subject: "Away",
	textBody: "Away.",
	htmlBody: null,
};
const rulesOf = () =>
	inMailbox(MAILBOX, (sql) => [
		...sql.exec(`SELECT id, kind, sender, body FROM rules ORDER BY id`),
	]);
const mailOf = () =>
	inMailbox(MAILBOX, (sql) => [...sql.exec(`SELECT id, folder_id FROM emails ORDER BY id`)]);

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	expect((await owner.signIn("owner@example.com")).status).toBe(200);
	expect((await createMailbox(owner.cookie, MAILBOX)).status).toBe(201);
	const key = await owner.post("/api/v1/keys", {
		name: "writes",
		access: "write",
		mailboxes: [MAILBOX],
	});
	expect(key.status).toBe(201);
	token = (await json<{ token: string }>(key)).token;
	fake = await fakeSender(MAILBOX);
	// The owner's own automatic reply is on: what a tool must not be able to set off.
	const saved = await owner.fetch(`${M}/auto-reply`, {
		method: "PUT",
		body: JSON.stringify(REPLY),
	});
	expect(saved.status).toBe(200);
});

describe("the tools", () => {
	it("are the ones they were, and none is about rules, blocking or an automatic reply", () => {
		expect(MCP_TOOL_NAMES.filter((name) => ABOUT_RULES.test(name))).toEqual([]);
		expect(AGENT_TOOL_NAMES.filter((name) => ABOUT_RULES.test(name))).toEqual([]);
		expect(MCP_TOOLS.map((tool) => tool.name).filter((name) => ABOUT_RULES.test(name))).toEqual([]);
	});
});

describe("the environment the tools run with", () => {
	it("cannot reach the rules of a mailbox, nor file an arrival", async () => {
		expect([...RULE_METHODS].sort()).toEqual([
			"addImageSender",
			"addTrustedSender",
			"arrivalOf",
			"arrived",
			"beginArrival",
			"blockSender",
			"claimArrival",
			"clearPhishing",
			"dropArrival",
			"fileArrival",
			"filesStored",
			"getAutoReply",
			"getImageSenders",
			"getRules",
			"getTrustedSenders",
			"provenSender",
			"removeImageSender",
			"removeTrustedSender",
			"reportPhishing",
			"setAutoReply",
			"setRules",
			"unblockSender",
		]);
		// One address on the list, so that taking it off would be seen.
		await inMailbox(MAILBOX, (sql) =>
			sql.exec(
				`INSERT INTO rules (id, kind, position, sender, body, set_at, set_by)
				 VALUES ('img_listed', 'images', 0, 'listed@elsewhere.test', '{}', '2026-11-29T00:00:00.000Z', 'owner'),
				        ('tru_listed', 'trusted', 0, 'trusted@elsewhere.test', '{}', '2026-12-31T00:00:00.000Z', 'owner')`,
			),
		);
		const before = { rules: await rulesOf(), mail: await mailOf() };
		const guarded = withoutSend(env as unknown as Env);
		// However the handle is made: by the shared helper, or by the object's own name (ADR-0029).
		const name = (await mailboxName(MAILBOX)).id;
		const handles = [
			await getMailboxStub(guarded, MAILBOX),
			guarded.MAILBOX.get(guarded.MAILBOX.idFromName(name)),
			guarded.MAILBOX.getByName(name),
		] as unknown as Handle[];
		const arrival = {
			kind: "parsed",
			email: {
				subject: "Filed by a tool",
				sender: "victim@elsewhere.test",
				recipient: MAILBOX,
				body: "x",
			},
			attachments: [],
			auth_results: null,
			facts: {
				from: "victim@elsewhere.test",
				fromName: "",
				recipients: [MAILBOX],
				subject: "Filed by a tool",
				text: "x",
				hasAttachment: false,
				autoSubmitted: null,
				list: false,
			},
		};
		for (const handle of handles) {
			const tried: [string, Promise<unknown> | undefined][] = [
				["getRules", handle.getRules?.()],
				[
					"setRules",
					handle.setRules?.(
						[
							{
								id: "rul_000000000000000000000001",
								conditions: { subject: "x" },
								actions: { place: "trash" },
							},
						],
						"a-tool",
					),
				],
				["blockSender", handle.blockSender?.("boss@example.com", "a-tool")],
				["unblockSender", handle.unblockSender?.("boss@example.com")],
				["getAutoReply", handle.getAutoReply?.()],
				[
					"setAutoReply",
					handle.setAutoReply?.({ ...REPLY, textBody: "Written by a tool" }, "a-tool"),
				],
				[
					"beginArrival",
					handle.beginArrival?.({
						id: "by-a-tool",
						raw_key: "raw/by-a-tool",
						raw_size: 1,
						envelope_from: "victim@elsewhere.test",
					}),
				],
				["fileArrival", handle.fileArrival?.("by-a-tool", arrival)],
				// ADR-0030: what the handler and the queue's consumer do with an arrival.
				["arrived", handle.arrived?.("by-a-tool")],
				["arrivalOf", handle.arrivalOf?.("by-a-tool")],
				["claimArrival", handle.claimArrival?.("by-a-tool")],
				["dropArrival", handle.dropArrival?.("by-a-tool")],
				["filesStored", handle.filesStored?.("by-a-tool", ["a-file"])],
				// ADR-0021, decision 12: the addresses whose remote images are shown.
				["getImageSenders", handle.getImageSenders?.()],
				["addImageSender", handle.addImageSender?.("tracker@elsewhere.test", "a-tool")],
				["removeImageSender", handle.removeImageSender?.("listed@elsewhere.test")],
				// ADR-0035, decision 10: the trusted senders.
				["getTrustedSenders", handle.getTrustedSenders?.()],
				["addTrustedSender", handle.addTrustedSender?.("friend@elsewhere.test", "a-tool")],
				["removeTrustedSender", handle.removeTrustedSender?.("trusted@elsewhere.test")],
				["provenSender", handle.provenSender?.("any-message")],
				// ADR-0034, decision 11: reporting phishing and taking the mark off.
				["reportPhishing", handle.reportPhishing?.("any-message", "a-tool")],
				["clearPhishing", handle.clearPhishing?.("any-message")],
			];
			for (const [name, attempt] of tried) {
				await expect(attempt, name).rejects.toBeInstanceOf(AgentSendRefused);
			}
			// Everything else is the mailbox's own: the handle reads as it always did.
			const places = ((await handle.getFolders?.()) ?? []) as { id: string }[];
			expect(places.map((place) => place.id)).toContain("inbox");
		}
		await letLeave(MAILBOX);
		expect({ rules: await rulesOf(), mail: await mailOf() }).toEqual(before);
		expect(await inMailbox(MAILBOX, (sql) => [...sql.exec(`SELECT * FROM arrivals`)])).toEqual([]);
		expect(fake.calls).toHaveLength(0);
		await inMailbox(MAILBOX, (sql) =>
			sql.exec(`DELETE FROM rules WHERE kind IN ('images', 'trusted')`),
		);
	});

	it("control: the mailbox's own handle has those methods, and filing an arrival is answered", async () => {
		const real = (await getMailboxStub(env as unknown as Env, MAILBOX)) as unknown as Handle;
		expect(await real.getRules?.()).toEqual({ rules: [], blocked: [] });
		expect(await real.addImageSender?.("asker@elsewhere.test", "the-owner")).toMatchObject({
			made: true,
		});
		expect(await real.getImageSenders?.()).toMatchObject([{ sender: "asker@elsewhere.test" }]);
		expect(await real.removeImageSender?.("asker@elsewhere.test")).toBe(true);
		expect(await real.addTrustedSender?.("asker@elsewhere.test", "the-owner")).toMatchObject({
			made: true,
		});
		expect(await real.getTrustedSenders?.()).toMatchObject([{ sender: "asker@elsewhere.test" }]);
		expect(await real.provenSender?.("no-such-message")).toBeNull();
		expect(await real.removeTrustedSender?.("asker@elsewhere.test")).toBe(true);
		expect(await real.getAutoReply?.()).toMatchObject({ reply: { isEnabled: true } });
		// The handler hands the instance's limit with it (ADR-0027): here the Free plan's.
		await real.beginArrival?.(
			{
				id: "by-the-handler",
				raw_key: "raw/by-the-handler",
				raw_size: 1,
				envelope_from: "asker@elsewhere.test",
			},
			1_000_000_000,
		);
		expect(
			await real.fileArrival?.("by-the-handler", {
				kind: "parsed",
				email: {
					subject: "Filed by the handler",
					sender: "asker@elsewhere.test",
					recipient: MAILBOX,
					body: "x",
					thread_id: "by-the-handler",
				},
				attachments: [],
				auth_results: null,
				facts: {
					from: "asker@elsewhere.test",
					fromName: "",
					recipients: [MAILBOX],
					subject: "Filed by the handler",
					text: "x",
					hasAttachment: false,
					autoSubmitted: null,
					list: false,
				},
			}),
		).toBe("filed");
		await letLeave(MAILBOX);
		// So what the guarded handle refuses is a way to make the mailbox send.
		expect(fake.calls.map((call) => call.to)).toEqual([["asker@elsewhere.test"]]);
	});
});

describe("a program's key", () => {
	it("opens none of the routes of the rules or of the lists of senders, with or without the app's origin", async () => {
		const routes: [string, string][] = [
			["GET", `${M}/rules`],
			["PUT", `${M}/rules`],
			["POST", `${M}/blocked-senders`],
			["DELETE", `${M}/blocked-senders`],
			["GET", `${M}/auto-reply`],
			["PUT", `${M}/auto-reply`],
			["GET", `${M}/image-senders`],
			["POST", `${M}/image-senders`],
			["DELETE", `${M}/image-senders`],
			["GET", `${M}/trusted-senders`],
			["POST", `${M}/trusted-senders`],
			["DELETE", `${M}/trusted-senders`],
		];
		for (const [method, path] of routes) {
			for (const origin of [ORIGIN, undefined]) {
				const res = await SELF.fetch(`${ORIGIN}${await byId(path)}`, {
					method,
					headers: {
						authorization: `Bearer ${token}`,
						"content-type": "application/json",
						...(origin === undefined ? {} : { origin }),
					},
					...(method === "GET" ? {} : { body: "{}" }),
				});
				expect([401, 403], `${method} ${path}`).toContain(res.status);
			}
		}
		expect(await rulesOf()).toHaveLength(1);
	});
});
