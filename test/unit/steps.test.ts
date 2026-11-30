// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { describe, expect, it } from "vitest";
import { type ListPage, stepFrom } from "../../modules/mail/app/lib/steps.ts";

/** A list of seven lines, three on a page: a b c | d e f | g. */
const pages: Record<number, ListPage> = {
	1: { ids: ["a", "b", "c"], page: 1, pageSize: 3, total: 7 },
	2: { ids: ["d", "e", "f"], page: 2, pageSize: 3, total: 7 },
	3: { ids: ["g"], page: 3, pageSize: 3, total: 7 },
};

describe("Newer and Older in an open conversation", () => {
	it("step to the line above and the line below on the same page", () => {
		expect(stepFrom(pages[2], "e", "newer")).toEqual({ page: 2, at: 0 });
		expect(stepFrom(pages[2], "e", "older")).toEqual({ page: 2, at: 2 });
	});

	it("Older from the last line of a page leads to the first line of the next page", () => {
		expect(stepFrom(pages[1], "c", "older")).toEqual({ page: 2, at: 0 });
		expect(stepFrom(pages[2], "f", "older")).toEqual({ page: 3, at: 0 });
	});

	it("Newer from the first line of a page leads to the last line of the page before it", () => {
		expect(stepFrom(pages[2], "d", "newer")).toEqual({ page: 1, at: "last" });
		expect(stepFrom(pages[3], "g", "newer")).toEqual({ page: 2, at: "last" });
	});

	it("Newer leads nowhere from the very first line of the list", () => {
		expect(stepFrom(pages[1], "a", "newer")).toBeUndefined();
		expect(stepFrom(pages[1], "a", "older")).toEqual({ page: 1, at: 1 });
	});

	it("Older leads nowhere from the very last line of the list", () => {
		expect(stepFrom(pages[3], "g", "older")).toBeUndefined();
	});

	it("a full last page leads nowhere past its end", () => {
		const whole: ListPage = { ids: ["d", "e", "f"], page: 2, pageSize: 3, total: 6 };
		expect(stepFrom(whole, "f", "older")).toBeUndefined();
	});

	it("a list of one page never leaves it", () => {
		const one: ListPage = { ids: ["a", "b"], page: 1, pageSize: 2, total: 2 };
		expect(stepFrom(one, "a", "newer")).toBeUndefined();
		expect(stepFrom(one, "b", "older")).toBeUndefined();
	});

	it("leads nowhere from a conversation that is not on the page", () => {
		expect(stepFrom(pages[2], "a", "newer")).toBeUndefined();
		expect(stepFrom(pages[2], "a", "older")).toBeUndefined();
	});
});
