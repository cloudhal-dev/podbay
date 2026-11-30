// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Inbound mail through the queue, for the Workers-runtime tests (ADR-0030).
 *
 * Since ADR-0030 the `email` handler stores the original and the mailbox object sends a pointer
 * to the inbound queue; the Worker's `queue()` handler files it. A test that delivers mail does
 * both, one after the other, with `receive`: the mailbox's queue binding is one of the tests
 * (`HeldQueue`), which keeps what it was sent and sends nothing, and what it kept is handed to the
 * Worker's `queue()` handler as the platform hands a batch (`createMessageBatch`, read back with
 * `getQueueResult`, docs/cloudflare/ledger.json: tooling.vitest.queue_batch). So whether the
 * local runtime runs a consumer by itself never decides what a test sees; one test asks that on
 * purpose (`inbound-queue.test.ts`).
 */
import {
	createExecutionContext,
	createMessageBatch,
	env,
	getQueueResult,
	runInDurableObject,
} from "cloudflare:test";
import worker from "../../apps/podbay/workers/app.ts";
import { mailboxAddressFor } from "../../modules/mail/shared/inbound.ts";
import { mailboxOfAddress } from "../../modules/mail/worker/lib/addresses.ts";
import {
	type ArrivalPointer,
	arrivalPointer,
} from "../../modules/mail/worker/lib/inbound-pointer.ts";
import { mailboxName, objectAt, testEnv } from "./helpers.ts";

/** The inbound queue's name in the repository's configuration. */
export const QUEUE = "podbay-inbound";

type TestEnv = Parameters<typeof worker.email>[1];

/** A queue binding of the tests: it keeps what it is sent, sends nothing, and can refuse. */
export class HeldQueue {
	readonly sent: { body: unknown; options?: QueueSendOptions }[] = [];
	/** While true, every send throws, as a queue that refuses does. */
	refuse = false;
	/** How many sends were refused. */
	refused = 0;

	async send(body: unknown, options?: QueueSendOptions): Promise<void> {
		if (this.refuse) {
			this.refused += 1;
			throw new Error("The queue refused the message");
		}
		// What the platform keeps is the message as JSON: a copy, never the sender's object.
		this.sent.push({ body: JSON.parse(JSON.stringify(body)), options });
	}

	async sendBatch(messages: Iterable<MessageSendRequest>): Promise<void> {
		for (const message of messages) await this.send(message.body, message);
	}

	/** What was sent since the last call, taken out. */
	take(): unknown[] {
		return this.sent.splice(0).map((one) => one.body);
	}
}

const held = new Map<string, HeldQueue>();

/**
 * Puts a queue of the tests in place of the mailbox object's `INBOUND` binding, as the send
 * binding is replaced in `sending-helpers.ts`. It holds while the object stays in memory, so it
 * is put in place again at every delivery; the same queue is kept for one mailbox.
 */
export async function holdQueue(address: string): Promise<HeldQueue> {
	const queue = held.get(address) ?? new HeldQueue();
	held.set(address, queue);
	await runInDurableObject(await objectAt(address), (instance) => {
		const object = instance as unknown as { env: { INBOUND?: unknown } };
		if (object.env.INBOUND === queue) return;
		object.env = Object.create(object.env, { INBOUND: { value: queue, enumerable: true } });
	});
	return queue;
}

let nextMessage = 0;

/**
 * Hands these bodies to the Worker's `queue()` handler as one batch, as the platform does, each
 * with this many attempts so far; answers what it acknowledged and retried.
 */
export async function consume(
	bodies: readonly unknown[],
	given: TestEnv = env as unknown as TestEnv,
	attempts = 1,
): Promise<
	Awaited<ReturnType<typeof getQueueResult>> & {
		delays: { msgId: string; delaySeconds?: number }[];
	}
> {
	const batch = createMessageBatch(
		QUEUE,
		bodies.map((body) => {
			nextMessage += 1;
			return { id: `message-${nextMessage}`, timestamp: new Date(), attempts, body };
		}),
	);
	// The pool's result says which messages were retried, not after how long: the delay asked
	// for is kept here, beside it.
	const delays: { msgId: string; delaySeconds?: number }[] = [];
	for (const message of batch.messages) {
		const retry = message.retry.bind(message);
		Object.defineProperty(message, "retry", {
			value: (options?: QueueRetryOptions) => {
				delays.push({ msgId: message.id, delaySeconds: options?.delaySeconds });
				retry(options);
			},
		});
	}
	const ctx = createExecutionContext();
	await worker.queue(batch, given, ctx);
	return { ...(await getQueueResult(batch, ctx)), delays };
}

/** The pointer the mailbox sends for each arrival that waits in it, oldest first. */
export async function waitingPointers(address: string): Promise<ArrivalPointer[]> {
	const mailbox = await mailboxName(address);
	const ids = await runInDurableObject(await objectAt(mailbox), (_object, state) =>
		[...state.storage.sql.exec(`SELECT id FROM arrivals ORDER BY started_at, id`)].map((row) =>
			String(row.id),
		),
	);
	return ids.map((id) => arrivalPointer(mailbox.id, id));
}

/** Files what waits in a mailbox, as the queue's consumer does: a pointer at a time. */
export async function fileWaiting(
	address: string,
	given: TestEnv = env as unknown as TestEnv,
): Promise<void> {
	for (const pointer of await waitingPointers(address)) await consume([pointer], given);
}

/**
 * A message delivered as the platform delivers it: the `email` handler with the test's message,
 * environment and context, then the Worker's `queue()` handler for every pointer the mailbox
 * sent meanwhile. What the handler throws is thrown here, and then nothing is filed.
 */
export async function receive(
	message: ForwardableEmailMessage,
	given: TestEnv,
	ctx: ExecutionContext,
): Promise<void> {
	const address = mailboxAddressFor(String(message.to));
	// The mailbox an address picks, its own or an alias (ADR-0036), as routing picks it.
	const known = address === null ? null : await mailboxOfAddress(testEnv.DB, address);
	const queue = known === null ? null : await holdQueue(known.address);
	await worker.email(message, given, ctx);
	if (queue === null) return;
	for (const body of queue.take()) await consume([body], given);
}
