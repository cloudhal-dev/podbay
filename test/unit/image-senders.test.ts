/**
 * Tier 0: whether a message's remote images are shown without being asked (ADR-0021,
 * decisions 3, 5, 6 and 11; boundary B2). One pure function decides, from the mailbox's list,
 * the sender its row keeps and the place it is in:
 *
 * - only one whole address, exactly as listed, in another case too;
 * - never a domain, never another address at the same domain, never a name beside an address;
 * - never in Spam, whatever the list says;
 * - a request names one whole address, in a body with nothing else.
 */
import { describe, expect, it } from "vitest";
import { Folders } from "../../modules/mail/shared/folders.ts";
import {
	IMAGE_SENDER_LIMIT,
	imageSenderOf,
	imagesShownFor,
} from "../../modules/mail/shared/image-senders.ts";
import { RULE_LIMITS } from "../../modules/mail/shared/rules.ts";
import { parseImageSender } from "../../modules/mail/shared/rules-schema.ts";

const LIST = ["ada@sender.test", "news@letters.test"];

describe("whose images are shown (decision 3)", () => {
	it("a listed address in the Inbox, and in any other case", () => {
		expect(imagesShownFor(LIST, "ada@sender.test", Folders.INBOX, null)).toBe(true);
		expect(imagesShownFor(LIST, "Ada@Sender.TEST", Folders.INBOX, null)).toBe(true);
		expect(imagesShownFor(LIST, " ada@sender.test ", Folders.ARCHIVE, null)).toBe(true);
	});

	it("nothing changes for a sender who was not named: an empty list shows nothing", () => {
		expect(imagesShownFor([], "ada@sender.test", Folders.INBOX, null)).toBe(false);
		expect(imagesShownFor(LIST, "grace@elsewhere.test", Folders.INBOX, null)).toBe(false);
	});

	it("never another address at the same domain, nor a part of one", () => {
		expect(imagesShownFor(LIST, "bob@sender.test", Folders.INBOX, null)).toBe(false);
		expect(imagesShownFor(LIST, "ada@sender.test.evil.test", Folders.INBOX, null)).toBe(false);
		expect(imagesShownFor(LIST, "xada@sender.test", Folders.INBOX, null)).toBe(false);
		expect(imagesShownFor(LIST, "ada@sub.sender.test", Folders.INBOX, null)).toBe(false);
	});

	it("never by a domain, even one written on the list", () => {
		expect(imagesShownFor(["@sender.test"], "ada@sender.test", Folders.INBOX, null)).toBe(false);
		expect(imagesShownFor(["sender.test"], "ada@sender.test", Folders.INBOX, null)).toBe(false);
		expect(imagesShownFor(LIST, "@sender.test", Folders.INBOX, null)).toBe(false);
		expect(imagesShownFor(LIST, "sender.test", Folders.INBOX, null)).toBe(false);
		// A row whose sender is a domain, matched by a domain on the list, is not a sender either.
		expect(imagesShownFor(["@sender.test"], "@sender.test", Folders.INBOX, null)).toBe(false);
	});

	it("never for a name equal to a listed address beside another address", () => {
		expect(imagesShownFor(LIST, '"ada@sender.test" <evil@other.test>', Folders.INBOX, null)).toBe(
			false,
		);
		expect(imagesShownFor(LIST, "ada@sender.test <evil@other.test>", Folders.INBOX, null)).toBe(
			false,
		);
		expect(imagesShownFor(LIST, "ada@sender.test, evil@other.test", Folders.INBOX, null)).toBe(
			false,
		);
	});

	it("never for a sender that is not text", () => {
		for (const sender of [undefined, null, 1, ["ada@sender.test"], { sender: "ada@sender.test" }]) {
			expect(imagesShownFor(LIST, sender, Folders.INBOX, null)).toBe(false);
		}
	});
});

describe("never in Spam (decision 5)", () => {
	it("a listed address in Spam shows nothing", () => {
		expect(imagesShownFor(LIST, "ada@sender.test", Folders.SPAM, null)).toBe(false);
		expect(imagesShownFor(LIST, "ADA@SENDER.TEST", Folders.SPAM, null)).toBe(false);
	});

	it("a message without a place shows nothing", () => {
		expect(imagesShownFor(LIST, "ada@sender.test", undefined, null)).toBe(false);
		expect(imagesShownFor(LIST, "ada@sender.test", null, null)).toBe(false);
	});
});

describe("never for a message reported as phishing (ADR-0034, decision 6)", () => {
	it("a listed sender's reported message shows nothing, in the Inbox or wherever it is", () => {
		const mark = { at: "2026-11-30T10:00:00.000Z" };
		for (const place of [Folders.INBOX, Folders.ARCHIVE, Folders.SPAM, "a-label-place"]) {
			expect(imagesShownFor(LIST, "ada@sender.test", place, mark), place).toBe(false);
		}
	});

	it("any mark is a mark: only null and nothing at all are none", () => {
		for (const mark of [{}, "2026-11-30", 1, true, false, 0, ""]) {
			expect(imagesShownFor(LIST, "ada@sender.test", Folders.INBOX, mark), String(mark)).toBe(
				false,
			);
		}
		expect(imagesShownFor(LIST, "ada@sender.test", Folders.INBOX, null)).toBe(true);
		expect(imagesShownFor(LIST, "ada@sender.test", Folders.INBOX, undefined)).toBe(true);
	});
});

describe("what a request names (decision 11)", () => {
	it("one whole address, in lower case", () => {
		expect(imageSenderOf(" Ada@Sender.TEST ")).toBe("ada@sender.test");
		expect(parseImageSender({ sender: "Ada@Sender.TEST" })).toBe("ada@sender.test");
	});

	it.each([
		"",
		"ada",
		"ada@",
		"@",
		"sender.test",
		"@sender.test",
		"ada@sender",
		"two@addresses.test, more@addresses.test",
		"a b@c.test",
		"Ada <ada@sender.test>",
		`${"a".repeat(320)}@sender.test`,
	])("refuses %j", (sender) => {
		expect(imageSenderOf(sender)).toBeNull();
		expect(parseImageSender({ sender })).toBeNull();
	});

	it("refuses a body with anything else in it, or no body", () => {
		expect(parseImageSender({ sender: "ada@sender.test", kind: "address" })).toBeNull();
		expect(parseImageSender({ sender: "ada@sender.test", extra: true })).toBeNull();
		expect(parseImageSender({})).toBeNull();
		expect(parseImageSender(null)).toBeNull();
		expect(parseImageSender("ada@sender.test")).toBeNull();
		expect(parseImageSender({ sender: ["ada@sender.test"] })).toBeNull();
	});

	it("holds as many addresses as the block list (decision 10)", () => {
		expect(IMAGE_SENDER_LIMIT).toBe(RULE_LIMITS.blocked);
	});
});
