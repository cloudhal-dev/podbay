// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * B1 and B8 (ADR-0030, decision 5): `pnpm static inbound` holds the mailbox object as the only
 * producer of the inbound queue, and the queue's consumer as the only code that parses mail
 * (scripts/checks/inbound.ts).
 */
import { describe, expect, it } from "vitest";
import {
	ARRIVAL,
	CONSUMER,
	check,
	inboundProblems,
	PRODUCER,
} from "../../scripts/checks/inbound.ts";

const SEND = "await object.env.INBOUND.send(pointer, { contentType: 'json' });";
const PARSE = 'import PostalMime, { type Email } from "postal-mime";';

describe("pnpm static inbound", () => {
	it("names the one producer and the one parser", () => {
		expect(PRODUCER).toBe("modules/mail/worker/durableObject/ringing.ts");
		expect(CONSUMER).toBe("modules/mail/worker/filing.ts");
	});

	it("lets the producer send once, and nothing else send at all", () => {
		expect(inboundProblems(PRODUCER, SEND)).toEqual([]);
		expect(inboundProblems(PRODUCER, `${SEND}\n${SEND}`)).toEqual([
			`${PRODUCER}: reads the inbound queue 2 times, not once`,
		]);
		expect(inboundProblems(PRODUCER, "const nothing = 1;")).toHaveLength(1);
		for (const file of [
			"apps/podbay/workers/app.ts",
			"modules/mail/worker/arrival.ts",
			"modules/mail/worker/routes/mailboxes.ts",
		]) {
			expect(inboundProblems(file, `await env.INBOUND.send(x);`), file).toEqual([
				`${file}: reads the inbound queue; only ${PRODUCER} may (ADR-0030, B8)`,
			]);
		}
	});

	it("lets the arrival write no line itself: its event names the sender and the recipient", () => {
		expect(ARRIVAL).toBe("modules/mail/worker/arrival.ts");
		expect(
			inboundProblems(
				ARRIVAL,
				'import { errorFields, type Lines } from "@podbay/platform/log";\nawait lines.warn("a.b");',
			),
		).toEqual([]);
		for (const writes of [
			'import { errorFields, log } from "@podbay/platform/log";',
			'import { log as other } from "@podbay/platform/log";',
			'console.warn("x");',
		]) {
			expect(inboundProblems(ARRIVAL, writes), writes).toHaveLength(1);
		}
		// Everywhere else a line is the log module's business, and the lint's.
		expect(inboundProblems(CONSUMER, `${PARSE}\nlog.warn("a.b");`)).toEqual([]);
	});

	it("lets the consumer import the parser once, and nothing else import it at all", () => {
		expect(inboundProblems(CONSUMER, PARSE)).toEqual([]);
		for (const parse of [
			PARSE,
			'import PostalMime from "postal-mime";',
			'const { default: PostalMime } = await import("postal-mime");',
			'export { default } from "postal-mime";',
		]) {
			expect(inboundProblems("modules/mail/worker/arrival.ts", parse), parse).toEqual([
				`modules/mail/worker/arrival.ts: imports the mail parser; only ${CONSUMER} may (ADR-0030, B1)`,
			]);
		}
	});

	it("leaves alone the parser's types, prose about it, and code that is not shipped", () => {
		const file = "modules/mail/worker/lib/rule-facts.ts";
		expect(inboundProblems(file, 'import type { Email } from "postal-mime";')).toEqual([]);
		expect(inboundProblems(file, '// import PostalMime from "postal-mime";')).toEqual([]);
		expect(inboundProblems("test/unit/x.test.ts", `${PARSE}\n${SEND}`)).toEqual([]);
		expect(inboundProblems("scripts/x.ts", PARSE)).toEqual([]);
	});

	it("passes on this repository", async () => {
		expect(await check.run()).toEqual([]);
	});
});
