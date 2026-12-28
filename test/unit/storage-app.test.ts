// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What the app offers and shows of a mailbox that fills up (ADR-0027, decisions 1, 2 and 10;
 * ADR-0040, decision 5). The Worker decides what is taken; these say what is offered, and the
 * browser tests are not written for it yet (docs/status.md).
 */
import type { MailboxStorage } from "@podbay/mail/shared";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import {
	keptIn,
	offersDeleteForever,
	offersTrash,
	onFreePlan,
	percentOf,
	STORAGE_READ_EVERY_MS,
	sendsReadMarks,
	sizeText,
	writesRefused,
} from "../../modules/mail/app/lib/storage";
import { queryKeys } from "../../modules/mail/app/queries/keys";
import { refreshStorage } from "../../modules/mail/app/queries/storage";

const GB = 1_000_000_000;
const at = (percent: number, state: MailboxStorage["state"]): MailboxStorage => ({
	used: Math.floor((GB * percent) / 100),
	limit: GB,
	assumed: true,
	state,
	files: 0,
});

describe("what the app offers at each step (ADR-0040, decision 5)", () => {
	it.each([
		["ok", at(10, "ok"), false, true, true, false],
		["warn", at(80, "warn"), false, true, true, false],
		["refusing", at(95, "refusing"), true, true, true, false],
		["refusing at 98 percent", at(98, "refusing"), true, true, true, true],
		["full", at(100, "full"), true, false, false, true],
		["full by memory", at(5, "full"), true, false, false, true],
	] as const)(
		"%s: delete forever %s, Trash %s, read marks %s, writes refused %s",
		(_name, storage, forever, trash, read, refused) => {
			expect(offersDeleteForever(storage)).toBe(forever);
			expect(offersTrash(storage)).toBe(trash);
			expect(sendsReadMarks(storage)).toBe(read);
			expect(writesRefused(storage)).toBe(refused);
		},
	);

	it("offers everything as usual before the size is read", () => {
		expect(offersDeleteForever(undefined)).toBe(false);
		expect(offersTrash(undefined)).toBe(true);
		expect(sendsReadMarks(undefined)).toBe(true);
	});

	it("says the Free plan's daily writes only under the Free plan's limit (ADR-0040, decision 9)", () => {
		expect(onFreePlan({ limit: GB })).toBe(true);
		expect(onFreePlan({ limit: 10 * GB })).toBe(false);
		expect(onFreePlan(undefined)).toBe(false);
	});
});

describe("how full is said", () => {
	it("in the platform's units, a gigabyte of a billion bytes", () => {
		expect(sizeText(GB, "en")).toBe("1 GB");
		expect(sizeText(10 * GB, "en")).toBe("10 GB");
		expect(sizeText(950_000_000, "en")).toBe("950 MB");
		expect(sizeText(1_234_567, "en")).toBe("1.2 MB");
		expect(sizeText(999, "en")).toBe("999 B");
		expect(sizeText(4_096, "tr")).toBe("4 kB");
	});

	it("as text and files together, and as not known, never as zero, while the files are not (ADR-0047)", () => {
		expect(keptIn({ used: 2_000_000, files: 3 * GB })).toBe(3 * GB + 2_000_000);
		expect(keptIn({ used: 2_000_000, files: 0 })).toBe(2_000_000);
		expect(keptIn({ used: 2_000_000, files: null })).toBeNull();
	});

	it("in percent with one decimal, never above 100", () => {
		expect(percentOf({ used: 949_999_999, limit: GB })).toBe(94.9);
		expect(percentOf({ used: 950_000_000, limit: GB })).toBe(95);
		expect(percentOf({ used: 2 * GB, limit: GB })).toBe(100);
		expect(percentOf({ used: 1, limit: 0 })).toBe(100);
	});
});

describe("the size is read again at most once a minute (ADR-0027, decision 10)", () => {
	it("when mail arrives within the minute nothing is asked; after it, the reading is stale", () => {
		const client = new QueryClient();
		const key = queryKeys.storage.mailbox("desk@example.com");
		client.setQueryData(key, at(10, "ok"), { updatedAt: 1_000_000 });
		refreshStorage(client, "desk@example.com", 1_000_000 + STORAGE_READ_EVERY_MS - 1);
		expect(client.getQueryState(key)?.isInvalidated).toBe(false);
		refreshStorage(client, "desk@example.com", 1_000_000 + STORAGE_READ_EVERY_MS);
		expect(client.getQueryState(key)?.isInvalidated).toBe(true);
	});
});
