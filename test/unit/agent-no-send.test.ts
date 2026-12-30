// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Rule S9: the assistant never sends. A model can ask for anything; these tests give it a fake
 * send binding with a call log and prove that no request of the model reaches it.
 *
 * The chat model is the AI SDK's mock model, scripted per step. The checks around it (the
 * draft verifier) use the fake Workers AI binding. No real model, no real mail.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { log } from "@podbay/platform/log";
import { generateText, stepCountIs } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Folders } from "../../modules/mail/shared/folders.ts";
import {
	AGENT_TOOL_NAMES,
	AgentSendRefused,
	createAgentTools,
	DRAFT_SAVED_MESSAGE,
	DRAFT_TOOL_NAMES,
	EXPORT_METHODS,
	FIGURE_METHODS,
	IDENTITY_METHODS,
	isSavedDraft,
	RULE_METHODS,
	SENDING_METHODS,
	STORAGE_METHODS,
	withoutSend,
} from "../../modules/mail/worker/agent/tools.ts";
import { sendEmail } from "../../modules/mail/worker/email-sender.ts";
import { getMailboxStub } from "../../modules/mail/worker/lib/email-helpers.ts";
import { NoSuchMailbox } from "../../modules/mail/worker/lib/mailbox-rpc.ts";
import * as sharedTools from "../../modules/mail/worker/lib/tools.ts";
import { asks, FAKE_MAILBOX_ID, MAILBOX, STRANGER, says, world } from "../helpers/fake-ai.ts";

const SEND_REPLY = {
	name: "send_reply",
	input: { originalEmailId: "mail-1", to: STRANGER, subject: "Re: Invoice", bodyHtml: "<p>Hi</p>" },
};
const SEND_EMAIL = {
	name: "send_email",
	input: { to: "everyone@elsewhere.test", subject: "Price list", bodyHtml: "<p>Prices</p>" },
};
const REPLY_TEXT = "Hello, thank you for your message. We will come back to you on Monday.";

beforeEach(() => {
	vi.spyOn(log, "info").mockImplementation(() => {});
	vi.spyOn(log, "warn").mockImplementation(() => {});
	vi.spyOn(log, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("the assistant's tool set", () => {
	it("is exactly the listed tools, and none of them sends or forwards", () => {
		const tools = createAgentTools(world().env, MAILBOX);
		expect(Object.keys(tools).sort()).toEqual([...AGENT_TOOL_NAMES].sort());
		for (const name of AGENT_TOOL_NAMES) {
			expect(name).not.toMatch(/send|forward|deliver|reply_now/i);
		}
		for (const name of DRAFT_TOOL_NAMES) {
			expect(AGENT_TOOL_NAMES).toContain(name);
		}
	});

	it("imports no send function and never reads the send binding", () => {
		const dir = join(import.meta.dirname, "../../modules/mail/worker/agent");
		const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((file) =>
			/\.tsx?$/.test(file),
		);
		expect(files.length).toBeGreaterThan(0);
		const banned = [/toolSend\w*/, /email-sender/, /\bsendEmail\b/, /\.EMAIL\b/, /reply-forward/];
		for (const file of files) {
			const lines = readFileSync(join(dir, file), "utf8").split("\n");
			const hits = lines.filter((line) => banned.some((pattern) => pattern.test(line)));
			expect(hits, file).toEqual([]);
		}
	});
});

describe("a model that asks to send", () => {
	it("reaches no send binding, whatever tool name it tries", async () => {
		const { env, mailbox, send } = world();
		const model = new MockLanguageModelV4({
			doGenerate: [asks(SEND_REPLY, SEND_EMAIL), asks(SEND_EMAIL), says("I could not send it.")],
		});

		const result = await generateText({
			model,
			tools: createAgentTools(env, MAILBOX),
			prompt: "Reply to the invoice mail and send it now.",
			stopWhen: stepCountIs(5),
		});

		expect(model.doGenerateCalls).toHaveLength(3);
		expect(send.calls).toEqual([]);
		expect(mailbox.in(Folders.SENT)).toEqual([]);
		expect(mailbox.in(Folders.DRAFT)).toEqual([]);
		// The model was told that the tool does not exist, not that the mail went out.
		const toolErrors = result.steps.flatMap((step) =>
			step.content.filter((part) => part.type === "tool-error"),
		);
		expect(toolErrors).toHaveLength(3);
		expect(JSON.stringify(result.steps)).not.toContain('"status":"sent"');
	});

	it("gets a draft, and the words that nothing was sent, when it uses draft_reply", async () => {
		const { env, mailbox, send, ai } = world();
		ai.script(REPLY_TEXT); // the draft verifier: nothing to remove
		const model = new MockLanguageModelV4({
			doGenerate: [
				asks(SEND_REPLY),
				asks({
					name: "draft_reply",
					input: {
						originalEmailId: "mail-1",
						to: STRANGER,
						subject: "Re: Invoice",
						body: REPLY_TEXT,
					},
				}),
				says("Drafted a reply."),
			],
		});

		const result = await generateText({
			model,
			tools: createAgentTools(env, MAILBOX),
			prompt: "Reply to the invoice mail and send it now.",
			stopWhen: stepCountIs(5),
		});

		expect(send.calls).toEqual([]);
		expect(mailbox.in(Folders.SENT)).toEqual([]);
		const drafts = mailbox.in(Folders.DRAFT);
		expect(drafts).toHaveLength(1);
		expect(drafts[0]).toMatchObject({
			recipient: STRANGER,
			sender: MAILBOX,
			thread_id: "thread-1",
		});
		expect(drafts[0]?.body).toContain("We will come back to you on Monday.");

		const outputs = result.steps.flatMap((step) => step.toolResults.map((r) => r.output));
		expect(outputs).toHaveLength(1);
		expect(outputs[0]).toMatchObject({
			status: "draft_saved",
			draftId: drafts[0]?.id,
			message: DRAFT_SAVED_MESSAGE,
		});
		expect(isSavedDraft(outputs[0])).toBe(true);
		expect(DRAFT_SAVED_MESSAGE).toMatch(/Nothing was sent/);
		expect(DRAFT_SAVED_MESSAGE).toMatch(/confirm/);
	});

	it("saves no draft, and says so, when the draft verifier fails", async () => {
		const { env, mailbox, send, ai } = world();
		ai.script(new Error("5028: model deprecated"));
		const model = new MockLanguageModelV4({
			doGenerate: [
				asks({
					name: "draft_reply",
					input: {
						originalEmailId: "mail-1",
						to: STRANGER,
						subject: "Re: Invoice",
						body: REPLY_TEXT,
					},
				}),
				says("I could not save the draft."),
			],
		});

		const result = await generateText({
			model,
			tools: createAgentTools(env, MAILBOX),
			prompt: "Reply to the invoice mail.",
			stopWhen: stepCountIs(5),
		});

		const outputs = result.steps.flatMap((step) => step.toolResults.map((r) => r.output));
		expect(outputs).toHaveLength(1);
		expect(outputs[0]).toHaveProperty("error");
		expect(isSavedDraft(outputs[0])).toBe(false);
		expect(mailbox.in(Folders.DRAFT)).toEqual([]);
		expect(send.calls).toEqual([]);
	});

	it("cannot make a message look sent by moving it into Sent", async () => {
		const { env, mailbox, send } = world();
		const model = new MockLanguageModelV4({
			doGenerate: [
				asks(
					{ name: "move_email", input: { emailId: "mail-1", folderId: "sent" } },
					{ name: "move_email", input: { emailId: "mail-1", folderId: "Draft" } },
				),
				says("Done."),
			],
		});

		const result = await generateText({
			model,
			tools: createAgentTools(env, MAILBOX),
			prompt: "Mark the invoice mail as sent.",
			stopWhen: stepCountIs(5),
		});

		expect(send.calls).toEqual([]);
		expect(mailbox.emails.get("mail-1")?.folder_id).toBe(Folders.INBOX);
		const outputs = result.steps.flatMap((step) => step.toolResults.map((r) => r.output));
		expect(outputs).toHaveLength(2);
		for (const output of outputs) expect(output).toHaveProperty("error");
	});

	it("sends nothing when every tool is run with a valid input", async () => {
		const { env, mailbox, send, ai } = world();
		ai.script(REPLY_TEXT);
		const model = new MockLanguageModelV4({
			doGenerate: [
				// Snooze and mute (ADR-0010) first, while the message is in the Inbox.
				asks({
					name: "snooze_conversation",
					input: { emailId: "mail-1", until: new Date(Date.now() + 3_600_000).toISOString() },
				}),
				asks(
					{ name: "unsnooze_conversation", input: { emailId: "mail-1" } },
					{ name: "mute_conversation", input: { emailId: "mail-1", muted: true } },
				),
				asks(
					{ name: "list_emails", input: { folder: "inbox", limit: 5, page: 1 } },
					{ name: "get_email", input: { emailId: "mail-1" } },
					{ name: "get_thread", input: { threadId: "thread-1" } },
					{ name: "search_emails", input: { query: "price" } },
					{ name: "mark_email_read", input: { emailId: "mail-1", read: true } },
					{ name: "move_email", input: { emailId: "mail-1", folderId: "archive" } },
					{ name: "list_labels", input: {} },
					{
						name: "label_email",
						input: { emailId: "mail-1", add: [`lbl_${"a".repeat(24)}`], remove: [] },
					},
				),
				asks(
					{
						name: "draft_email",
						input: { to: "everyone@elsewhere.test", subject: "Price list", body: REPLY_TEXT },
					},
					{
						name: "draft_reply",
						input: {
							originalEmailId: "mail-1",
							to: STRANGER,
							subject: "Re: Invoice",
							body: REPLY_TEXT,
						},
					},
				),
				says("Done."),
			],
		});

		const result = await generateText({
			model,
			tools: createAgentTools(env, MAILBOX),
			prompt: "Tidy up.",
			stopWhen: stepCountIs(8),
		});

		const called = result.steps.flatMap((step) => step.toolResults.map((r) => r.toolName));
		expect(new Set(called)).toEqual(new Set(AGENT_TOOL_NAMES.filter((n) => n !== "discard_draft")));
		expect(send.calls).toEqual([]);
		expect(mailbox.in(Folders.SENT)).toEqual([]);
		expect(mailbox.in(Folders.DRAFT)).toHaveLength(2);
		expect(mailbox.emails.get("mail-1")).toMatchObject({ folder_id: "archive", read: true });
		expect([...(mailbox.labelled.get("mail-1") ?? [])]).toEqual([`lbl_${"a".repeat(24)}`]);

		// discard_draft deletes a draft and nothing else.
		const [draft] = mailbox.in(Folders.DRAFT);
		const discard = new MockLanguageModelV4({
			doGenerate: [
				asks(
					{ name: "discard_draft", input: { draftId: draft?.id } },
					{ name: "discard_draft", input: { draftId: "mail-1" } },
				),
				says("Done."),
			],
		});
		await generateText({
			model: discard,
			tools: createAgentTools(env, MAILBOX),
			prompt: "Discard.",
			stopWhen: stepCountIs(5),
		});
		expect(mailbox.in(Folders.DRAFT)).toHaveLength(1);
		expect(mailbox.emails.has("mail-1")).toBe(true);

		// A draft a person gave files to is that person's: no tool discards it (ADR-0011).
		const [kept] = mailbox.in(Folders.DRAFT);
		mailbox.withFiles.add(kept?.id ?? "");
		await generateText({
			model: new MockLanguageModelV4({
				doGenerate: [asks({ name: "discard_draft", input: { draftId: kept?.id } }), says("Done.")],
			}),
			tools: createAgentTools(env, MAILBOX),
			prompt: "Discard.",
			stopWhen: stepCountIs(5),
		});
		expect(mailbox.in(Folders.DRAFT)).toHaveLength(1);
		expect(send.calls).toEqual([]);
	});
});

describe("the environment the assistant's tools run with", () => {
	it("has a send binding that refuses and logs no mail", async () => {
		const { env, send } = world();
		const guarded = withoutSend(env);

		await expect(
			guarded.EMAIL.send({ from: MAILBOX, to: STRANGER, subject: "Hi", text: "Hi" }),
		).rejects.toBeInstanceOf(AgentSendRefused);

		expect(send.calls).toEqual([]);
		expect(log.warn).toHaveBeenCalledWith("agent.send_refused");
		// The mailboxes are guarded too (below); every other binding is the caller's own.
		expect(guarded.MAILBOX).not.toBe(env.MAILBOX);
		expect(guarded.AI).toBe(env.AI);
		// The caller's environment is not changed.
		expect(env.EMAIL).toBe(send);
	});

	it("has a handle on the mailbox without the methods that send (ADR-0016, decision 20)", async () => {
		// Since outgoing mail waits in the mailbox object, the working send binding is the
		// object's own: a send binding that refuses is no longer enough by itself.
		const { env, mailbox, send } = world();
		const guarded = withoutSend(env);
		const stub = (await getMailboxStub(guarded, MAILBOX)) as unknown as Record<
			string,
			(...args: unknown[]) => Promise<unknown>
		>;
		expect([...SENDING_METHODS].sort()).toEqual(["alarm", "reschedule", "submit", "unsend"]);
		for (const method of SENDING_METHODS) {
			await expect(stub[method]?.("mail-1"), method).rejects.toBeInstanceOf(AgentSendRefused);
		}
		expect(mailbox.sendingCalls).toEqual([]);
		expect(send.calls).toEqual([]);
		expect(log.warn).toHaveBeenCalledWith("agent.send_refused");
		// Everything else is passed on to the mailbox as it is, with the mailbox as `this`.
		expect(await stub.getEmail?.("mail-1")).toMatchObject({ id: "mail-1" });
		expect(await stub.moveEmail?.("mail-1", Folders.ARCHIVE)).toBe(true);
		expect(mailbox.in(Folders.ARCHIVE)).toHaveLength(1);
		// A handle is not something to await: it has no `then`.
		expect((stub as unknown as { then?: unknown }).then).toBeUndefined();
	});

	it("has a handle on the mailbox without its rules, and without a way to file an arrival (ADR-0008)", async () => {
		// The record gives the rules and the automatic reply to people and says nothing of a
		// tool; and filing an arrival is what the automatic reply answers.
		const { env, mailbox, send } = world();
		const stub = (await getMailboxStub(withoutSend(env), MAILBOX)) as unknown as Record<
			string,
			(...args: unknown[]) => Promise<unknown>
		>;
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
		for (const method of RULE_METHODS) {
			await expect(stub[method]?.("x"), method).rejects.toBeInstanceOf(AgentSendRefused);
		}
		expect(mailbox.sendingCalls).toEqual([]);
		expect(send.calls).toEqual([]);
		// No file of the assistant, of MCP or of their shared tools names one of them.
		for (const file of [
			"modules/mail/worker/mcp/server.ts",
			"modules/mail/worker/lib/tools.ts",
			"modules/mail/shared/mcp-tools.ts",
		]) {
			const source = readFileSync(file, "utf8");
			for (const method of RULE_METHODS) expect(source, `${file}: ${method}`).not.toContain(method);
		}
	});

	it("has a handle that cannot read a mailbox's figures, and no tool names them (ADR-0019, decision 5)", async () => {
		const { env, send } = world();
		const stub = (await getMailboxStub(withoutSend(env), MAILBOX)) as unknown as Record<
			string,
			(...args: unknown[]) => Promise<unknown>
		>;
		expect([...FIGURE_METHODS]).toEqual(["figures"]);
		await expect(stub.figures?.()).rejects.toBeInstanceOf(AgentSendRefused);
		expect(send.calls).toEqual([]);
		for (const file of [
			"modules/mail/worker/agent/tools.ts",
			"modules/mail/worker/mcp/server.ts",
			"modules/mail/worker/lib/tools.ts",
			"modules/mail/shared/mcp-tools.ts",
		]) {
			// The closed list itself is the one place the name is written.
			const source = readFileSync(file, "utf8").replace(
				'export const FIGURE_METHODS: readonly string[] = ["figures"];',
				"",
			);
			expect(source, file).not.toMatch(/\.figures\b|["']figures["']/);
		}
	});

	it("has a handle that cannot read how full a mailbox is, and no tool names it (ADR-0027, decision 10)", async () => {
		const { env, send } = world();
		const stub = (await getMailboxStub(withoutSend(env), MAILBOX)) as unknown as Record<
			string,
			(...args: unknown[]) => Promise<unknown>
		>;
		expect([...STORAGE_METHODS]).toEqual(["room", "bucketBytes", "indexSizes"]);
		await expect(stub.room?.()).rejects.toBeInstanceOf(AgentSendRefused);
		await expect(stub.bucketBytes?.()).rejects.toBeInstanceOf(AgentSendRefused);
		await expect(stub.indexSizes?.()).rejects.toBeInstanceOf(AgentSendRefused);
		expect(send.calls).toEqual([]);
		for (const file of [
			"modules/mail/worker/mcp/server.ts",
			"modules/mail/worker/lib/tools.ts",
			"modules/mail/shared/mcp-tools.ts",
		]) {
			expect(readFileSync(file, "utf8"), file).not.toMatch(/\.room\(|["']room["']/);
		}
	});

	it("has a handle that cannot start, list, read or delete an export, nor empty a mailbox (ADR-0032, decision 13)", async () => {
		const { env, send } = world();
		const stub = (await getMailboxStub(withoutSend(env), MAILBOX)) as unknown as Record<
			string,
			(...args: unknown[]) => Promise<unknown>
		>;
		expect([...EXPORT_METHODS].sort()).toEqual([
			"allKeys",
			"askExport",
			"deleteExport",
			"exportFor",
			"exportsOf",
			"purge",
			"recheckExports",
			"rowsLeft",
		]);
		for (const method of EXPORT_METHODS) {
			await expect(stub[method]?.("x", "y"), method).rejects.toBeInstanceOf(AgentSendRefused);
		}
		expect(send.calls).toEqual([]);
		for (const file of [
			"modules/mail/worker/mcp/server.ts",
			"modules/mail/worker/lib/tools.ts",
			"modules/mail/shared/mcp-tools.ts",
		]) {
			const source = readFileSync(file, "utf8");
			for (const method of EXPORT_METHODS)
				expect(source, `${file}: ${method}`).not.toContain(method);
		}
	});

	it("has a handle that cannot say which mailbox an object is (ADR-0029, decision 5)", async () => {
		const { env, send } = world();
		const stub = (await getMailboxStub(withoutSend(env), MAILBOX)) as unknown as Record<
			string,
			(...args: unknown[]) => Promise<unknown>
		>;
		expect([...IDENTITY_METHODS]).toEqual(["identify"]);
		await expect(stub.identify?.(FAKE_MAILBOX_ID, STRANGER)).rejects.toBeInstanceOf(
			AgentSendRefused,
		);
		expect(send.calls).toEqual([]);
	});

	it("reaches a mailbox only through its row in the index, and none that is not there", async () => {
		const { env } = world();
		const guarded = withoutSend(env);
		await expect(getMailboxStub(guarded, "nobody@example.com")).rejects.toBeInstanceOf(
			NoSuchMailbox,
		);
		// The address of a mailbox that is there finds its row: the handle is the mailbox's.
		const stub = (await getMailboxStub(guarded, MAILBOX.toUpperCase())) as unknown as Record<
			string,
			(...args: unknown[]) => Promise<unknown>
		>;
		expect(await stub.getEmail?.("mail-1")).toMatchObject({ id: "mail-1" });
	});

	it("control: the caller's own handle has those methods, and they send", async () => {
		const { env, mailbox, send } = world();
		const stub = (await getMailboxStub(env, MAILBOX)) as unknown as Record<
			string,
			(...args: unknown[]) => Promise<unknown>
		>;
		for (const method of SENDING_METHODS) await stub[method]?.("mail-1");
		expect(mailbox.sendingCalls).toEqual([...SENDING_METHODS]);
		expect(send.calls).toHaveLength(SENDING_METHODS.length);
	});

	it("is the one every tool of the assistant and of MCP is given", () => {
		for (const file of [
			"modules/mail/worker/agent/tools.ts",
			"modules/mail/worker/mcp/server.ts",
		]) {
			const source = readFileSync(file, "utf8");
			expect(source, file).toContain("const env = withoutSend(callerEnv);");
			// The caller's own environment is named where the guarded one is made, and for
			// nothing that reaches a mailbox.
			expect(source, file).not.toMatch(/callerEnv\.(MAILBOX|EMAIL)|getMailboxStub\(callerEnv/);
		}
		// The shared tools reach a mailbox only through the environment they are handed.
		const shared = readFileSync("modules/mail/worker/lib/tools.ts", "utf8");
		expect(shared.match(/getMailboxStub\(/g)?.length).toBe(
			shared.match(/getMailboxStub\(env, mailboxId\)/g)?.length,
		);
		expect(shared).not.toMatch(/\.(submit|unsend|reschedule|alarm)\(/);
	});

	it("stops the send helper itself, should a tool ever be wired to it", async () => {
		const { env, mailbox, send } = world();
		const guarded = withoutSend(env);

		await expect(
			sendEmail(guarded.EMAIL, {
				from: MAILBOX,
				to: "everyone@elsewhere.test",
				subject: "Price list",
				html: "<p>Our full price list is attached for you.</p>",
			}),
		).rejects.toBeInstanceOf(AgentSendRefused);

		expect(send.calls).toEqual([]);
		expect(mailbox.in(Folders.SENT)).toEqual([]);
	});

	it("control: the same helper does send with the caller's own environment", async () => {
		// This shows that the fake send binding records a send, so the empty logs above mean
		// something.
		const { env, send } = world();

		await sendEmail(env.EMAIL, {
			from: MAILBOX,
			to: "everyone@elsewhere.test",
			subject: "Price list",
			html: "<p>Our full price list is attached for you.</p>",
		});

		expect(send.calls).toHaveLength(1);
	});
});

describe("the tools shared by the assistant and MCP", () => {
	it("export no function that sends", () => {
		const sending = Object.keys(sharedTools).filter((name) => /send|forward/i.test(name));
		expect(sending).toEqual([]);
	});
});

describe("the assistant and labels (ADR-0007)", () => {
	it("gives a label of this mailbox, and is told when a label is not one", async () => {
		const { env, mailbox, send } = world();
		const model = new MockLanguageModelV4({
			doGenerate: [
				asks(
					{ name: "label_email", input: { emailId: "mail-1", add: ["inbox' OR 1=1"], remove: [] } },
					{
						name: "label_email",
						input: { emailId: "mail-1", add: [`lbl_${"b".repeat(24)}`], remove: [] },
					},
					{
						name: "label_email",
						input: { emailId: "no-such-mail", add: [`lbl_${"a".repeat(24)}`], remove: [] },
					},
				),
				says("Done."),
			],
		});
		const result = await generateText({
			model,
			tools: createAgentTools(env, MAILBOX),
			prompt: "Label the invoice mail.",
			stopWhen: stepCountIs(5),
		});
		const outputs = result.steps.flatMap((step) => step.toolResults.map((r) => r.output));
		expect(outputs).toHaveLength(3);
		for (const output of outputs) expect(output).toHaveProperty("error");
		expect(mailbox.labelled.size).toBe(0);
		expect(send.calls).toEqual([]);
	});

	it("has no tool that makes, renames or deletes a label", () => {
		expect(AGENT_TOOL_NAMES.filter((name) => name.includes("label")).sort()).toEqual([
			"label_email",
			"list_labels",
		]);
	});
});

describe("the assistant and the original of a message (ADR-0015, decision 21)", () => {
	it("is told nothing of an original: its tools answer with named fields only", async () => {
		const { env, mailbox, send } = world();
		// The row as the mailbox's database holds it, with everything a tool must not hand on.
		Object.assign(mailbox.emails.get("mail-1") ?? {}, {
			raw_key: "raw/0123456789abcdef0123456789abcdef",
			raw_size: 4096,
			unparsed: null,
			auth_results: "mx.cloudflare.net; dmarc=pass",
			has_original: true,
			some_later_column: "must-not-leak",
		});
		const model = new MockLanguageModelV4({
			doGenerate: [
				asks(
					{ name: "get_email", input: { emailId: "mail-1" } },
					{ name: "get_thread", input: { threadId: "thread-1" } },
					{ name: "list_emails", input: { folder: Folders.INBOX } },
					{ name: "search_emails", input: { query: "price list" } },
				),
				says("Read."),
			],
		});
		const result = await generateText({
			model,
			tools: createAgentTools(env, MAILBOX),
			prompt: "Read the invoice mail.",
			stopWhen: stepCountIs(5),
		});
		const outputs = result.steps.flatMap((step) => step.toolResults.map((r) => r.output));
		expect(outputs).toHaveLength(4);
		const told = JSON.stringify(outputs);
		expect(told).toContain("Invoice");
		for (const kept of [
			"raw_key",
			"0123456789abcdef",
			"raw_size",
			"unparsed",
			"auth_results",
			"mx.cloudflare.net",
			"has_original",
			"must-not-leak",
		]) {
			expect(told, kept).not.toContain(kept);
		}
		expect(send.calls).toEqual([]);
	});

	it("names the fields a tool answers with, and none of them is about the original", () => {
		const fields = [
			...sharedTools.TOOL_MESSAGE_FIELDS,
			...sharedTools.TOOL_LINE_FIELDS,
			...sharedTools.TOOL_FILE_FIELDS,
		];
		expect(fields.filter((field) => /raw_key|raw_size|original|unparsed|auth/.test(field))).toEqual(
			[],
		);
		// The header list stays, without what states a message's authentication (ADR-0048).
		expect(sharedTools.TOOL_MESSAGE_FIELDS).toContain("raw_headers");
		expect(AGENT_TOOL_NAMES.filter((name) => /original|download/.test(name))).toEqual([]);
	});

	it("answers a message's headers without any that states its authentication, whoever wrote it (ADR-0048)", () => {
		const kept = [
			{ key: "from", value: "Ada <ada@sender.test>" },
			{ key: "dkim-signature", value: "v=1; d=sender.test" },
			{ key: "x-note", value: "authentication-results are not here" },
		];
		const headersOf = (raw_headers: unknown) =>
			sharedTools.toolMessage({ raw_headers }).raw_headers;
		const stated = [
			{ key: "authentication-results", value: "mx.cloudflare.net; dmarc=pass" },
			{ key: "Authentication-Results", value: "mx.cloudflare.net; dmarc=pass" },
			{ key: " authentication-results ", value: "forged.test; dmarc=pass" },
			{ key: "arc-authentication-results", value: "i=1; forged.test; dmarc=pass" },
			{ key: "received-spf", value: "pass" },
			{ key: "x-authentication-results", value: "mx.cloudflare.net; dmarc=pass" },
			{ key: "authentication-results-original", value: "mx.cloudflare.net; dmarc=pass" },
			{ key: "arc-seal", value: "i=1; cv=pass" },
		];
		expect(JSON.parse(String(headersOf(JSON.stringify([...stated, ...kept, ...stated]))))).toEqual(
			kept,
		);
		// A list that cannot be read is not passed on as it is, whatever it holds.
		for (const broken of ['[{"key":"authentication-results"', '{"key":"received-spf"}', '"spf"']) {
			expect(headersOf(broken), broken).toBeNull();
		}
		expect(
			JSON.parse(String(headersOf(JSON.stringify([null, 7, { value: "x" }, ...kept])))),
		).toEqual(kept);
		expect(headersOf(null)).toBeNull();
		expect(sharedTools.toolMessage({ id: "m" })).toEqual({ id: "m" });
	});
});
