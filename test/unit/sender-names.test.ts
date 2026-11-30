// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: a sender's name (ADR-0033, decisions 2 to 5; boundary B1). The name in `From` is words
 * a stranger chose, so the one function that keeps it gives no name at all for one that hides or
 * bends what it says, or looks like an address, and the address is then shown alone.
 *
 * Each refused class is tried as written and in its NFKC look-alike, and against the test the
 * recipient's name shares (`hidesWhatTextSays`): the two names refuse the same hidden characters.
 */
import { describe, expect, it } from "vitest";
import { hidesWhatTextSays, recipientName } from "../../modules/mail/shared/recipient-names.ts";
import {
	SENDER_NAME_LIMITS,
	senderName,
	senderNameBeside,
	senderNamesOf,
	shownSenderName,
} from "../../modules/mail/shared/sender-names.ts";

const ILSE = "ilse@northwind.test";

describe("a sender's name is kept", () => {
	it("as the sender gave it, trimmed", () => {
		expect(senderName("Ilse Brandt")).toBe("Ilse Brandt");
		expect(senderName("  Ilse Brandt  ")).toBe("Ilse Brandt");
		expect(senderName("Zoë Ünal")).toBe("Zoë Ünal");
		expect(senderName("Ayşe Yılmaz")).toBe("Ayşe Yılmaz");
	});

	it("with its commas, semicolons, colons and quotes: it is never written into a header", () => {
		expect(senderName("Brandt, Ilse")).toBe("Brandt, Ilse");
		expect(senderName("Team; Billing")).toBe("Team; Billing");
		expect(senderName("Re: Ilse")).toBe("Re: Ilse");
		expect(senderName('Ilse "the Brandt"')).toBe('Ilse "the Brandt"');
	});

	it("folded: a line break before a space or a tab, and every run of spaces, is one space", () => {
		expect(senderName("Ilse\r\n Brandt")).toBe("Ilse Brandt");
		expect(senderName("Ilse\n\tBrandt")).toBe("Ilse Brandt");
		expect(senderName("Ilse  \t  Brandt")).toBe("Ilse Brandt");
		expect(senderName("Ilse\tBrandt")).toBe("Ilse Brandt");
	});

	it("with another space character made a plain space", () => {
		expect(senderName("Ilse Brandt")).toBe("Ilse Brandt");
		expect(senderName("Ilse　Brandt")).toBe("Ilse Brandt");
		expect(senderName("Ilse  Brandt")).toBe("Ilse Brandt");
	});

	it("cut to 120 characters, by character and not by half of one", () => {
		expect(SENDER_NAME_LIMITS.name).toBe(120);
		expect(senderName("a".repeat(120))).toBe("a".repeat(120));
		expect(senderName("a".repeat(121))).toBe("a".repeat(120));
		const wide = "𝐀".repeat(121);
		expect([...(senderName(wide) ?? "")]).toHaveLength(120);
		// What the cut leaves at its end is trimmed again.
		expect(senderName(`${"a".repeat(119)} b`)).toBe("a".repeat(119));
	});
});

describe("no name is kept", () => {
	it("when none was given, or only spaces", () => {
		for (const given of [undefined, null, "", " ", "   ", "　", "  \t", 42, {}]) {
			expect(senderName(given), JSON.stringify(given)).toBeNull();
		}
	});

	it("when it is longer than 1,000 characters as given: it is not read", () => {
		expect(senderName("a".repeat(1000))).toBe("a".repeat(120));
		expect(senderName("a".repeat(1001))).toBeNull();
		expect(senderName(`Ilse${" ".repeat(1000)}`)).toBeNull();
	});

	it("when it holds a line break that folds nothing, as one that starts a header", () => {
		for (const given of [
			"Ilse\r\nBcc: other@example.test",
			"Ilse\nBcc: other",
			"Ilse\rBrandt",
			"Ilse Brandt\r\n",
			"\nIlse",
		]) {
			expect(senderName(given), JSON.stringify(given)).toBeNull();
		}
	});

	it("when it holds a control character", () => {
		for (const code of [0x00, 0x07, 0x1b, 0x7f, 0x85, 0x9f]) {
			expect(senderName(`Ilse${String.fromCodePoint(code)}Brandt`), code.toString(16)).toBeNull();
		}
	});

	it("when it holds a character that changes how the line reads", () => {
		// A right-to-left override, an isolate, a mark of direction, a line separator, the Arabic
		// letter mark, the word joiner and a soft hyphen.
		for (const code of [0x202e, 0x2066, 0x2069, 0x200f, 0x200e, 0x2028, 0x061c, 0x2060, 0x00ad]) {
			expect(senderName(`Ilse${String.fromCodePoint(code)}Brandt`), code.toString(16)).toBeNull();
		}
		expect(senderName("Ilse Brandt‮")).toBeNull();
	});

	it("when it holds a character that is not shown, inside a word or at its end", () => {
		// A zero-width space, joiner and non-joiner, a byte-order mark, a tag character, a
		// variation selector and the Hangul filler.
		for (const code of [0x200b, 0x200c, 0x200d, 0xfeff, 0xe0041, 0xfe0f, 0x3164]) {
			const character = String.fromCodePoint(code);
			expect(senderName(`Pay${character}Pal`), code.toString(16)).toBeNull();
			expect(senderName(`Ilse${character}`), code.toString(16)).toBeNull();
		}
	});

	it("when it is shaped like an address: @ < > ‹ ›, as written or as they look", () => {
		for (const given of [
			"billing@yourbank.example",
			"Ilse <other@example.test>",
			"<other@example.test>",
			"Ilse > Brandt",
			"‹Ilse›",
			// What only looks like an address: a full-width and a small commercial at, a
			// full-width less-than sign.
			"ceo＠example.com",
			"ceo﹫example.com",
			"＜other＞",
		]) {
			expect(senderName(given), given).toBeNull();
		}
	});

	it("when it holds an encoded word the parser left as it was", () => {
		expect(senderName("=?utf-8?q?ceo=40example.com?=")).toBeNull();
		expect(senderName("Ilse =?bogus?x?abc?=")).toBeNull();
		// As it looks: a full-width equals sign before a question mark.
		expect(senderName("Ilse ＝?utf-8?q?x?=")).toBeNull();
	});

	it("when what is HTML holds a tag: it is shaped like an address, and the address is shown", () => {
		expect(senderName("<b>Bold</b>")).toBeNull();
		expect(senderName("<img src=x onerror=alert(1)>")).toBeNull();
	});
});

describe("the refusals are the recipient's name's, shared and not copied", () => {
	it("every hidden or bending character a recipient's name refuses, a sender's refuses too", () => {
		let tried = 0;
		for (let code = 0; code <= 0x3000; code += 1) {
			// A tab is a space in a sender's name (decision 2), and is never shown as one.
			if (code === 0x09 || (code >= 0xd800 && code <= 0xdfff)) continue;
			const character = String.fromCodePoint(code);
			if (!hidesWhatTextSays(character)) continue;
			tried += 1;
			expect(senderName(`Ilse${character}Brandt`), code.toString(16)).toBeNull();
			expect(recipientName(`Ilse${character}Brandt`), code.toString(16)).toBeNull();
		}
		expect(tried).toBeGreaterThan(80);
	});
});

describe("a stored name is asked again when it is read", () => {
	it("is shown only when the function gives it back unchanged", () => {
		expect(shownSenderName("Ilse Brandt", ILSE)).toBe("Ilse Brandt");
		expect(shownSenderName("Ilse‮Brandt", ILSE)).toBeNull();
		expect(shownSenderName("  Ilse", ILSE)).toBeNull();
		expect(shownSenderName("a".repeat(121), ILSE)).toBeNull();
		expect(shownSenderName("ilse@northwind.test", ILSE)).toBeNull();
		expect(shownSenderName(null, ILSE)).toBeNull();
		expect(shownSenderName(7, ILSE)).toBeNull();
	});

	it("is shown only beside a whole address: a stored row with no address shows none", () => {
		for (const sender of ["", "PayPal Security", "@northwind.test", "ilse", null, undefined]) {
			expect(shownSenderName("Ilse Brandt", sender), String(sender)).toBeNull();
		}
	});
});

describe("a name stands beside a whole address, or not at all", () => {
	it("a From with no address keeps no name", () => {
		for (const sender of ["", "paypal security", "@paypal.test", "a@b@c.test"]) {
			expect(senderNameBeside(sender, "PayPal Security"), sender).toBeNull();
		}
		expect(senderNameBeside(ILSE, "Ilse Brandt")).toBe("Ilse Brandt");
	});
});

describe("a name says something: it has a letter or a number", () => {
	it("a name drawn as blank, or made of marks alone, is no name", () => {
		// The Braille pattern blank (U+2800), dashes, dots, symbols and emoji: nothing a reader can
		// take for a name, and the first is drawn as nothing at all.
		for (const given of ["⠀", "⠀⠀⠀", "---", "...", "★ ★", "😀😀", "· · ·"]) {
			expect(senderName(given), JSON.stringify(given)).toBeNull();
		}
	});

	it("a letter or a number in any script is enough", () => {
		for (const given of ["Ö", "名前", "7", "Ада", "علي", "R2-D2 ★"]) {
			expect(senderName(given), given).toBe(given);
		}
	});
});

describe("the names of a conversation's line", () => {
	const named = [
		{ sender: "ilse@northwind.test", name: "Ilse", date: "2026-11-01T00:00:00.000Z" },
		{ sender: "ilse@northwind.test", name: "Ilse Brandt", date: "2026-11-02T00:00:00.000Z" },
		{ sender: "ILSE@northwind.test", name: "Older", date: "2026-10-01T00:00:00.000Z" },
		{ sender: "bob@example.test", name: "Bob‮", date: "2026-11-03T00:00:00.000Z" },
		{ sender: "eve@example.test", name: "Eve", date: "2026-11-03T00:00:00.000Z" },
	];

	it("gives each participant the name of its newest named message", () => {
		expect(senderNamesOf("ilse@northwind.test, bob@example.test", named)).toEqual({
			"ilse@northwind.test": "Ilse Brandt",
		});
	});

	it("names no address that is not a participant, and passes over a name not taken now", () => {
		const names = senderNamesOf("ilse@northwind.test", named);
		expect(Object.keys(names)).toEqual(["ilse@northwind.test"]);
		expect(senderNamesOf("bob@example.test", named)).toEqual({});
		expect(senderNamesOf(null, named)).toEqual({});
	});
});
