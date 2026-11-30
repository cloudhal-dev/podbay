// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3, with the assistant switched on: the assistant's object is named as its mailbox's is
 * (ADR-0029, decision 4). The app names the mailbox by its address in the path; the Worker hands
 * the agents SDK the object's own name, which the SDK takes from the path as it stands.
 *
 * - a mailbox made now: its assistant is the object named by the mailbox's id, and the object
 *   named after its address is never reached;
 * - a mailbox made before: its assistant is the object named by its address, as it is (not
 *   written in the path's escaped form), where its history has always been.
 *
 * What the chat holds is read back through the route (`…/get-messages`); no model is called.
 */
import { runInDurableObject } from "cloudflare:test";
import { getAgentByName } from "agents";
import type { UIMessage } from "ai";
import { beforeAll, describe, expect, it } from "vitest";
import type { EmailAgent } from "../../modules/mail/worker/agent/index.ts";
import {
	createMailbox,
	mailboxName,
	makeOld,
	migrate,
	request,
	setupOwner,
	signIn,
	testEnv,
} from "../workerd/helpers.ts";

const NEW = "new-desk@example.com";
const OLD = "old-desk@example.com";
let cookie = "";

const agents = (testEnv as unknown as { EMAIL_AGENT: DurableObjectNamespace<EmailAgent> })
	.EMAIL_AGENT;

/** Puts one message into the chat history of the assistant's object of this name. */
async function told(objectName: string, text: string): Promise<void> {
	const stub = await getAgentByName(agents, objectName);
	const message: UIMessage = {
		id: crypto.randomUUID(),
		role: "user",
		parts: [{ type: "text", text }],
	};
	await runInDurableObject(stub, (agent) =>
		(agent as unknown as { persistMessages(list: UIMessage[]): Promise<void> }).persistMessages([
			message,
		]),
	);
}

/** The chat history as the app reads it, through the assistant's route for this address. */
async function history(address: string): Promise<string> {
	const res = await request(`/agents/email-agent/${encodeURIComponent(address)}/get-messages`, {
		cookie,
	});
	expect(res.status, address).toBe(200);
	return res.text();
}

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	cookie = await signIn("owner@example.com");
	expect((await createMailbox(cookie, NEW)).status).toBe(201);
	expect((await createMailbox(cookie, OLD)).status).toBe(201);
	await makeOld(OLD);
});

describe("the assistant's object", () => {
	it("is named by the mailbox's id for a mailbox made now", async () => {
		const row = await mailboxName(NEW);
		expect(row.objectName).toBe(row.id);
		await told(row.id, "kept by the id");
		await told(NEW, "kept by the address");
		const text = await history(NEW);
		expect(text).toContain("kept by the id");
		expect(text).not.toContain("kept by the address");
	});

	it("is named by the address as it is for a mailbox made before", async () => {
		expect((await mailboxName(OLD)).objectName).toBeNull();
		await told(OLD, "kept by the plain address");
		await told(encodeURIComponent(OLD), "kept by the escaped address");
		const text = await history(OLD);
		expect(text).toContain("kept by the plain address");
		expect(text).not.toContain("kept by the escaped address");
	});
});
