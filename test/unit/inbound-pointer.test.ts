// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * B8, ADR-0030 (decisions 2 and 8): the inbound queue's message is a pointer and nothing else,
 * read through a strict schema (`modules/mail/worker/lib/inbound-pointer.ts`).
 */
import { describe, expect, it } from "vitest";
import {
	arrivalPointer,
	parseArrivalPointer,
} from "../../modules/mail/worker/lib/inbound-pointer.ts";

const MAILBOX = "mbx_0f1e2d3c-4b5a-4968-8776-655443322110";
const ARRIVAL = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

describe("the inbound queue's pointer", () => {
	it("names a mailbox by its id and an arrival by its id, and holds nothing else", () => {
		const pointer = arrivalPointer(MAILBOX, ARRIVAL);
		expect(pointer).toEqual({ v: 1, kind: "arrival", mailbox: MAILBOX, arrival: ARRIVAL });
		expect(parseArrivalPointer(JSON.parse(JSON.stringify(pointer)))).toEqual(pointer);
	});

	it("refuses anything that is not exactly a pointer", () => {
		const good = arrivalPointer(MAILBOX, ARRIVAL);
		for (const body of [
			{ ...good, mailbox: "desk@example.com" },
			{ ...good, mailbox: "mbx_../../raw" },
			{ ...good, mailbox: MAILBOX.toUpperCase() },
			{ ...good, arrival: "raw/0123456789abcdef0123456789abcdef" },
			{ ...good, arrival: "" },
			{ ...good, v: 2 },
			{ ...good, v: "1" },
			{ ...good, kind: "event" },
			{ ...good, address: "ada@sender.test" },
			{ ...good, subject: "Hello" },
			{ ...good, key: "mbx_x/raw/y" },
			{ v: 1, kind: "arrival", mailbox: MAILBOX },
			[good],
			JSON.stringify(good),
			null,
			undefined,
			42,
		]) {
			expect(parseArrivalPointer(body), JSON.stringify(body)).toBeNull();
		}
	});
});
