// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3: the log lines about a message that arrives (rule S7, #282).
 *
 * The platform adds the fields of the event to a line, and the event of the `email` handler
 * names the sender and the recipient. The local runtime adds nothing, so what is held here is
 * where a line is written: the handler hands each to the Worker's own entrypoint and writes none.
 */
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import worker from "../../apps/podbay/workers/app.ts";
import { STORAGE_LIMIT_KEY } from "../../packages/contract/storage-limit.ts";
import { seamOf, sizeAt } from "./full-helpers.ts";
import { inbound } from "./helpers.ts";
import { MAILBOX, plain, prepare, real, stoppedAt, type TestEnv } from "./original-helpers.ts";

const SENDER = "ada@sender.test";

/** What the handler handed over, and what was written with `console` meanwhile. */
interface Seen {
	handed: { level: string; event: string; fields: Record<string, unknown> }[];
	written: string[];
	threw: unknown;
	rejections: string[];
}

function watchConsole(): string[] {
	const written: string[] = [];
	for (const name of ["log", "info", "warn", "error", "debug"] as const) {
		vi.spyOn(console, name).mockImplementation((...parts: unknown[]) => {
			written.push(parts.map(String).join(" "));
		});
	}
	return written;
}

/** Hands a message to the `email` handler alone, with an entrypoint of the tests in its context. */
async function arrive(
	env: TestEnv,
	write?: (level: string, event: string, fields: Record<string, unknown>) => Promise<void>,
): Promise<Seen> {
	const handed: Seen["handed"] = [];
	const written = watchConsole();
	const ctx = createExecutionContext();
	const exports = {
		ArrivalLines: {
			write:
				write ??
				(async (level: string, event: string, fields: Record<string, unknown>) => {
					handed.push({ level, event, fields });
				}),
		},
	};
	const given = new Proxy(ctx, {
		get(target, name) {
			if (name === "exports") return exports;
			const value: unknown = Reflect.get(target, name, target);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
	const { message, rejections } = inbound(MAILBOX, plain("Lines"), { from: SENDER });
	let threw: unknown = null;
	try {
		await worker.email(message, env, given);
	} catch (error) {
		threw = error;
	}
	await waitOnExecutionContext(ctx);
	return { handed, written, threw, rejections };
}

/** The environment with one binding of the tests. */
const withBinding = (name: string, value: unknown): TestEnv =>
	Object.create(real, { [name]: { value, enumerable: true } }) as TestEnv;

const quoting = () => new Error(`refused for <${SENDER}> to <${MAILBOX}>`);
const brokenBucket = withBinding("BUCKET", {
	put: () => Promise.reject(quoting()),
	delete: () => Promise.reject(quoting()),
});
const brokenIndex = withBinding("DB", {
	prepare: () => {
		throw quoting();
	},
});

/** The index, with the statements that hold this text, or are bound to this value, refused. */
function indexWithout(part: string): TestEnv {
	const index = real.DB;
	return withBinding("DB", {
		prepare(query: string) {
			if (query.includes(part)) throw quoting();
			const statement = index.prepare(query);
			return {
				bind: (...values: unknown[]) => {
					if (values.includes(part)) throw quoting();
					return statement.bind(...values);
				},
				first: () => statement.first(),
				all: () => statement.all(),
				run: () => statement.run(),
			};
		},
	});
}

/** A line of the mailbox object, which has an event of its own. */
const ofTheObject = (line: string) => line.includes('"inbound.queued"');

describe("S7: the lines about a message that arrives", () => {
	beforeAll(prepare);
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("are none in the handler when all goes well", async () => {
		const seen = await arrive(real);
		expect(seen).toMatchObject({ threw: null, rejections: [], handed: [] });
		expect(seen.written.filter((line) => !ofTheObject(line))).toEqual([]);
	});

	it("are handed to the Worker's own entrypoint when the original cannot be stored", async () => {
		const seen = await arrive(brokenBucket);
		expect(seen.handed.map((line) => `${line.level} ${line.event}`)).toEqual([
			"error inbound.cleanup_failed",
			"error inbound.failed",
		]);
		expect(seen.written).toEqual([]);
	});

	it("are handed over whichever step fails, and the message is taken or not as before", async () => {
		const steps: [string, TestEnv, string[], boolean][] = [
			["the mailbox is told who it is", stoppedAt("identify"), ["mailbox.identify_failed"], true],
			[
				"the own address is written",
				indexWithout('insert or ignore into "mailbox_addresses"'),
				["mailbox.own_address_failed"],
				true,
			],
			["the limit is read", indexWithout(STORAGE_LIMIT_KEY), ["inbound.failed"], false],
			["the row is written", stoppedAt("beginArrival"), ["inbound.failed"], false],
			["the mailbox is told", stoppedAt("arrived"), ["inbound.ring_failed"], true],
			["the day is noted", indexWithout('set "arrived_on"'), ["address.not_noted"], true],
		];
		for (const [step, env, events, taken] of steps) {
			const seen = await arrive(env);
			expect(
				seen.handed.map((line) => line.event),
				step,
			).toEqual(events);
			expect(
				seen.written.filter((line) => !ofTheObject(line)),
				step,
			).toEqual([]);
			expect(seen.threw === null, step).toBe(taken);
			expect(seen.rejections, step).toEqual([]);
			vi.restoreAllMocks();
		}
	});

	it("are handed over when the mailbox is full, and the message is refused", async () => {
		await sizeAt(MAILBOX, 95);
		try {
			const seen = await arrive(real);
			expect(seen.handed.map((line) => `${line.level} ${line.event}`)).toEqual([
				"warn inbound.mailbox_full",
			]);
			expect(seen).toMatchObject({ written: [], threw: null, rejections: ["Mailbox full"] });
		} finally {
			await seamOf(MAILBOX, { size: null });
		}
	});

	it("are handed over when not even the mailbox can be found", async () => {
		const seen = await arrive(brokenIndex);
		expect(seen.handed.map((line) => line.event)).toEqual(["inbound.failed"]);
		expect(seen.written).toEqual([]);
	});

	it("leave a fixed text to be thrown, so the platform has no address to write down", async () => {
		for (const env of [brokenBucket, brokenIndex]) {
			const { threw } = await arrive(env);
			expect(threw).toBeInstanceOf(Error);
			const { message, stack, cause } = threw as Error;
			expect(message).toBe("The message was not taken");
			expect(`${message}${stack}`).not.toContain("@sender.test");
			expect(cause).toBeUndefined();
			vi.restoreAllMocks();
		}
	});

	it("are lost, not written in the handler, when they cannot be handed over", async () => {
		const seen = await arrive(brokenBucket, () => Promise.reject(new Error("no entrypoint")));
		expect(seen.written).toEqual([]);
		// The failure is still the one the sending server is told of.
		expect(seen.threw).toMatchObject({ message: "The message was not taken" });
	});

	it("are written by the entrypoint the runtime gives the handler, with addresses masked", async () => {
		const written = watchConsole();
		const ctx = createExecutionContext();
		const { message } = inbound(MAILBOX, plain("Lines"), { from: SENDER });
		await expect(worker.email(message, brokenBucket, ctx)).rejects.toThrow(
			"The message was not taken",
		);
		await waitOnExecutionContext(ctx);
		const lines = written.map((line) => JSON.parse(line) as Record<string, unknown>);
		expect(lines.map((line) => line.event)).toEqual(["inbound.cleanup_failed", "inbound.failed"]);
		expect(lines[1]).toMatchObject({
			level: "error",
			message: "refused for <<address>> to <<address>>",
		});
	});
});
