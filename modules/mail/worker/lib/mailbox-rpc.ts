// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * How a mailbox's objects are reached (ADR-0029, decisions 3 and 4), and the mailbox calls whose
 * types are narrowed here.
 *
 * **One way to a mailbox.** Its object and its assistant's are reached from its row in the index
 * and from nothing else: a mailbox made since this was built is named by its id (`mbx_…`,
 * written as `object_name`), inside the instance's place; one made before has no
 * `object_name` and is named by its address with no jurisdiction, as it always was. No other
 * code calls `idFromName`, `getByName` or `jurisdiction` on either namespace (`pnpm static
 * storage`). An address from a request or a message is only ever a key to look a row up by.
 */
import { jurisdictionOf, parsePlace } from "@podbay/contract/place";
import { routeAgentRequest } from "agents/routing";
import type { EmailAgent } from "../agent";
import type { MailboxDO } from "../durableObject/index";
import type { MailEnv } from "../env";
import type { ListOrder, SearchFilterOptions } from "./list-options";

/** What naming a mailbox's objects needs of its row in the index. */
export interface MailboxName {
	/** The index's id, `mbx_…`. */
	readonly id: string;
	/** The mailbox's address, canonical. */
	readonly address: string;
	/** Its own id for a mailbox made since ADR-0029, `null` for one made before. */
	readonly objectName: string | null;
}

/** A mailbox that is not in the index: nothing is reached for it. */
export class NoSuchMailbox extends Error {
	constructor() {
		super("No mailbox has that address");
		this.name = "NoSuchMailbox";
	}
}

type Namespaces = Pick<MailEnv, "MAILBOX" | "EMAIL_AGENT" | "DATA_PLACE">;

/** The instance's place, as configured. A value Podbay does not offer reaches nothing. */
function jurisdictionFor(env: Pick<MailEnv, "DATA_PLACE">) {
	const place = parsePlace(env.DATA_PLACE);
	if (place === null) throw new Error("DATA_PLACE names no place Podbay offers");
	return jurisdictionOf(place);
}

/**
 * The name and the jurisdiction a mailbox's objects have: its own id in the instance's place,
 * or, for a mailbox made before, its address and no jurisdiction.
 */
function objectOf(env: Pick<MailEnv, "DATA_PLACE">, mailbox: MailboxName) {
	if (mailbox.objectName === null) return { name: mailbox.address, jurisdiction: undefined };
	return { name: mailbox.objectName, jurisdiction: jurisdictionFor(env) };
}

/** The mailbox's Durable Object. The one function that names it (decision 3). */
export function mailboxStub(env: Namespaces, mailbox: MailboxName): DurableObjectStub<MailboxDO> {
	const { name, jurisdiction } = objectOf(env, mailbox);
	const namespace =
		jurisdiction === undefined ? env.MAILBOX : env.MAILBOX.jurisdiction(jurisdiction);
	return namespace.get(namespace.idFromName(name));
}

/** The assistant's object of the mailbox, named as its mailbox is (decision 4). */
export function agentStub(env: Namespaces, mailbox: MailboxName): DurableObjectStub<EmailAgent> {
	const { name, jurisdiction } = objectOf(env, mailbox);
	const namespace =
		jurisdiction === undefined ? env.EMAIL_AGENT : env.EMAIL_AGENT.jurisdiction(jurisdiction);
	return namespace.get(namespace.idFromName(name));
}

/**
 * Where the agents SDK routes the assistant's connection (decision 4): the path keeps the
 * address the app named, and the Worker hands the SDK the object's own name and place instead.
 */
export function agentRoute(
	env: Pick<MailEnv, "DATA_PLACE">,
	mailbox: MailboxName,
): { name: string; jurisdiction: ReturnType<typeof jurisdictionOf> } {
	return objectOf(env, mailbox);
}

/** The one part of `/agents/<part>/…` the assistant's connection may name: its own binding. */
export const AGENT_PATH_PART = "email-agent";

/** Headers the mailbox object takes from the Worker alone; none travels on from a browser. */
const WORKER_HEADERS = "x-podbay-";

/**
 * Hands a request for the assistant of this mailbox to the agents SDK (decision 4). The SDK
 * routes `/agents/<binding>/<name>` by the name as it stands in the path, so the Worker writes
 * the object's own name there (the mailbox's id, or the address of a mailbox made before, as it
 * is: an address holds no character the path changes), and hands the SDK an environment that
 * holds the assistant's binding alone, so no other object can be named by the path. A request
 * for any other binding, or whose name the path would not keep as it is, reaches nothing
 * (`null`). Headers the mailbox object takes from the Worker are taken off.
 */
export async function routeToAgent(
	env: Namespaces,
	mailbox: MailboxName,
	request: Request,
): Promise<Response | null> {
	const { name, jurisdiction } = objectOf(env, mailbox);
	const url = new URL(request.url);
	const parts = url.pathname.split("/");
	if (parts[1] !== "agents" || parts[2] !== AGENT_PATH_PART || parts.length < 4) return null;
	parts[3] = name;
	url.pathname = parts.join("/");
	if (url.pathname.split("/")[3] !== name) return null;
	const forwarded = new Request(url, request);
	for (const header of [...forwarded.headers.keys()]) {
		if (header.toLowerCase().startsWith(WORKER_HEADERS)) forwarded.headers.delete(header);
	}
	return routeAgentRequest(
		forwarded,
		{ EMAIL_AGENT: env.EMAIL_AGENT },
		jurisdiction === undefined ? {} : { jurisdiction },
	);
}

/** The row of the mailbox at `address`, as naming its objects needs it, or `null`. */
export async function mailboxNamed(db: D1Database, address: string): Promise<MailboxName | null> {
	const row = await db
		.prepare(`select "id", "address", "object_name" from "mailboxes" where "address" = ?1`)
		.bind(address)
		.first<{ id: string; address: string; object_name: string | null }>();
	return row === null ? null : { id: row.id, address: row.address, objectName: row.object_name };
}

/**
 * The row of the mailbox with this id in the index, or `null`: how the inbound queue's consumer
 * finds a mailbox, since a pointer names it by its id and never by its address (ADR-0030).
 */
export async function mailboxById(db: D1Database, id: string): Promise<MailboxName | null> {
	const row = await db
		.prepare(`select "id", "address", "object_name" from "mailboxes" where "id" = ?1`)
		.bind(id)
		.first<{ id: string; address: string; object_name: string | null }>();
	return row === null ? null : { id: row.id, address: row.address, objectName: row.object_name };
}

/**
 * The mailbox an assistant's object belongs to, from the name the object was reached by: its
 * `object_name`, or for a mailbox made before, its address. `null` when the mailbox is gone.
 */
export async function mailboxOfObject(db: D1Database, name: string): Promise<MailboxName | null> {
	const row = await db
		.prepare(
			`select "id", "address", "object_name" from "mailboxes"
			 where "object_name" = ?1 or ("object_name" is null and "address" = ?1)`,
		)
		.bind(name)
		.first<{ id: string; address: string; object_name: string | null }>();
	return row === null ? null : { id: row.id, address: row.address, objectName: row.object_name };
}

/**
 * The mailbox's object for an address, through its row in the index. For the assistant's and
 * MCP's tools, which are handed an address the caller may reach; a mailbox that is not there
 * is never made by being asked for.
 */
export async function mailboxStubFor(
	env: Namespaces & Pick<MailEnv, "DB">,
	address: string,
): Promise<DurableObjectStub<MailboxDO>> {
	const mailbox = await mailboxNamed(env.DB, address.toLowerCase());
	if (mailbox === null) throw new NoSuchMailbox();
	return mailboxStub(env, mailbox);
}

/**
 * The mailbox calls whose inferred RPC return types are too deep for the compiler
 * ("type instantiation is excessively deep"). Their results go straight into a JSON response,
 * so they are typed here by what the Worker needs: the arguments exactly, the rows as unknown.
 *
 * `mailboxQueries` is the one place that narrows the stub. Do not cast a stub anywhere else.
 */
export interface MailboxQueries {
	getThreadedEmails(options: {
		folder?: string;
		page?: number;
		limit?: number;
		order?: ListOrder;
	}): Promise<unknown[]>;
	countThreadedEmails(folder: string): Promise<number>;
	getThreadEmails(threadId: string): Promise<unknown[]>;
	searchEmails(
		options: SearchFilterOptions & { page?: number; limit?: number; order?: ListOrder },
	): Promise<unknown[]>;
	countSearchResults(options: SearchFilterOptions): Promise<number>;
	findThreadBySubject(subject: string, senderAddress?: string): Promise<string | null>;
	findThreadOfReferences(messageIds: string[], subject: string): Promise<string | null>;
}

export function mailboxQueries(stub: DurableObjectStub<MailboxDO>): MailboxQueries {
	return stub as unknown as MailboxQueries;
}
