/**
 * Tier 0: whether the automatic reply of a mailbox is owed for a message, and what its
 * settings may be (ADR-0008, decisions 8 to 10; RFC 3834). The decision is one pure function:
 * each of its refusals is a line of the record, tried here by itself and again in the Workers
 * runtime with a message that really arrives (test/workerd/auto-reply.test.ts). The choice to
 * answer only addresses the mailbox has written to (ADR-0023) is one more refusal, `not_known`,
 * asked once with the address the reply goes to (test/workerd/auto-reply-known.test.ts).
 */
import { describe, expect, it } from "vitest";
import {
	AUTO_REPLY,
	type AutoReply,
	answersAt,
	type ReplyQuestion,
	replyOwed,
	replySender,
} from "../../modules/mail/shared/rules.ts";
import { parseAutoReply } from "../../modules/mail/shared/rules-schema.ts";

const REPLY: AutoReply = {
	isEnabled: true,
	fromDate: null,
	toDate: null,
	subject: "Away",
	textBody: "I am away until Monday.",
	htmlBody: null,
	knownSendersOnly: false,
};
const NOW = Date.parse("2026-11-18T12:00:00Z");
const DAY = 24 * 60 * 60_000;

describe("when the automatic reply answers (decision 8)", () => {
	it("is on, has something to say, and is inside its dates", () => {
		expect(answersAt(REPLY, NOW)).toBe(true);
		expect(answersAt({ ...REPLY, isEnabled: false }, NOW)).toBe(false);
		expect(answersAt({ ...REPLY, textBody: null }, NOW)).toBe(false);
		expect(answersAt({ ...REPLY, textBody: "  " }, NOW)).toBe(false);
		expect(answersAt({ ...REPLY, textBody: null, htmlBody: "<p>Away</p>" }, NOW)).toBe(true);
	});

	it("answers from its beginning, and no longer at its end", () => {
		const at = (ms: number) => new Date(NOW + ms).toISOString();
		expect(answersAt({ ...REPLY, fromDate: at(1) }, NOW)).toBe(false);
		expect(answersAt({ ...REPLY, fromDate: at(0) }, NOW)).toBe(true);
		expect(answersAt({ ...REPLY, toDate: at(1) }, NOW)).toBe(true);
		expect(answersAt({ ...REPLY, toDate: at(0) }, NOW)).toBe(false);
		expect(answersAt({ ...REPLY, fromDate: at(-DAY), toDate: at(DAY) }, NOW)).toBe(true);
		// A date that cannot be read is no licence to answer.
		expect(answersAt({ ...REPLY, fromDate: "soon" }, NOW)).toBe(false);
		expect(answersAt({ ...REPLY, toDate: "later" }, NOW)).toBe(false);
	});

	it("has caps of its own below the mailbox's 20 in an hour and 100 in a day", () => {
		expect(AUTO_REPLY.perHour).toBeLessThan(20);
		expect(AUTO_REPLY.perDay).toBeLessThan(100);
		expect(AUTO_REPLY.oncePerSenderMs).toBe(7 * DAY);
		expect([AUTO_REPLY.header, AUTO_REPLY.headerValue]).toEqual(["Auto-Submitted", "auto-replied"]);
	});
});

describe("whether the automatic reply is owed (decision 9; RFC 3834)", () => {
	const asked = (over: Partial<ReplyQuestion> = {}): ReplyQuestion => ({
		reply: REPLY,
		now: NOW,
		mailbox: "desk@example.com",
		envelopeFrom: "Ada@Sender.test",
		envelopeRoutesTo: "ada@sender.test",
		facts: { recipients: ["desk@example.com"], autoSubmitted: null, list: false },
		outcome: { place: "inbox", blocked: false },
		blocked: [],
		// With the choice off the mailbox's known addresses are never asked: any case here that
		// asked would fail (ADR-0023, decision 3).
		isKnown: () => {
			throw new Error("the known addresses were asked while the choice is off");
		},
		lastAnsweredAt: null,
		lastHour: 0,
		lastDay: 0,
		room: true,
		...over,
	});
	const factsWith = (over: Partial<ReplyQuestion["facts"]>) => ({ ...asked().facts, ...over });

	it("goes to the envelope sender, in lower case, and to nobody else", () => {
		expect(replyOwed(asked())).toEqual({ to: "ada@sender.test" });
		expect(replyOwed(asked({ outcome: { place: "archive", blocked: false } }))).toEqual({
			to: "ada@sender.test",
		});
	});

	it("is not owed when the reply is off or outside its dates", () => {
		expect(replyOwed(asked({ reply: { ...REPLY, isEnabled: false } }))).toEqual({ no: "off" });
		expect(
			replyOwed(asked({ reply: { ...REPLY, toDate: new Date(NOW - 1).toISOString() } })),
		).toEqual({ no: "off" });
	});

	it.each([
		"auto-replied",
		"auto-generated",
		"AUTO-REPLIED",
		'auto-notified; owner-email="x@y.test"',
		"anything-else",
		"",
		"(no) yes",
		"no (never closed",
		"(a (nested) comment) no",
	])("never answers a message with Auto-Submitted: %s", (value) => {
		expect(replyOwed(asked({ facts: factsWith({ autoSubmitted: value }) }))).toEqual({
			no: "automatic",
		});
	});

	it("reads Auto-Submitted in time by its length, not by its square", () => {
		const started = performance.now();
		const value = "(".repeat(300_000);
		expect(replyOwed(asked({ facts: { ...factsWith({}), autoSubmitted: value } }))).toEqual({
			no: "automatic",
		});
		expect(performance.now() - started).toBeLessThan(2_000);
	});

	it.each(["no", "NO", " no ", "no; x=1", "no (a person)", "(one) no (two)", "no ((a)"])(
		"answers a message with Auto-Submitted: %s",
		(value) => {
			expect(replyOwed(asked({ facts: factsWith({ autoSubmitted: value }) }))).toEqual({
				to: "ada@sender.test",
			});
		},
	);

	it("never answers unless the mailbox's address is in To or Cc", () => {
		for (const recipients of [[], ["team@example.com"], ["desk@example.com.evil.test"]]) {
			expect(replyOwed(asked({ facts: factsWith({ recipients }) }))).toEqual({
				no: "not_addressed",
			});
		}
		expect(
			replyOwed(asked({ facts: factsWith({ recipients: ["x@y.test", "DESK@example.com"] }) })),
		).toEqual({
			to: "ada@sender.test",
		});
		expect(replyOwed(asked({ mailbox: " " }))).toEqual({ no: "not_addressed" });
	});

	describe("a mailbox with an alias treats every address as the mailbox (ADR-0036, decision 10)", () => {
		const addresses = ["desk@example.com", "help@example.com"];

		it("is owed when only the alias is in To or Cc", () => {
			expect(
				replyOwed(asked({ addresses, facts: factsWith({ recipients: ["HELP@example.com"] }) })),
			).toEqual({ to: "ada@sender.test" });
			// Without the alias the same message is not addressed to the mailbox.
			expect(replyOwed(asked({ facts: factsWith({ recipients: ["help@example.com"] }) }))).toEqual({
				no: "not_addressed",
			});
		});

		it("never answers the alias itself, also under a +tag", () => {
			expect(
				replyOwed(
					asked({
						addresses,
						envelopeFrom: "Help@Example.com",
						envelopeRoutesTo: "help@example.com",
					}),
				),
			).toEqual({ no: "no_sender" });
			expect(
				replyOwed(
					asked({
						addresses,
						envelopeFrom: "help+loop@example.com",
						envelopeRoutesTo: "help@example.com",
					}),
				),
			).toEqual({ no: "no_sender" });
		});
	});

	it("never answers mail that was filed in Spam or Trash, or whose sender is blocked", () => {
		expect(replyOwed(asked({ outcome: { place: "spam", blocked: false } }))).toEqual({
			no: "filed_away",
		});
		expect(replyOwed(asked({ outcome: { place: "trash", blocked: false } }))).toEqual({
			no: "filed_away",
		});
		expect(replyOwed(asked({ outcome: { place: "trash", blocked: true } }))).toEqual({
			no: "filed_away",
		});
		expect(replyOwed(asked({ outcome: { place: "inbox", blocked: true } }))).toEqual({
			no: "filed_away",
		});
	});

	it("never answers an envelope sender that is blocked, whatever the From of the message says", () => {
		// The block list is asked of the address in From, which is in the outcome; the reply goes
		// to the envelope sender, so that one is asked of the list too, as an address and a domain.
		expect(replyOwed(asked({ blocked: ["ada@sender.test"] }))).toEqual({ no: "filed_away" });
		expect(replyOwed(asked({ blocked: ["@sender.test"] }))).toEqual({ no: "filed_away" });
		expect(replyOwed(asked({ blocked: ["someone@sender.test", "@other.test"] }))).toEqual({
			to: "ada@sender.test",
		});
	});

	it("never answers a list or bulk mail", () => {
		expect(replyOwed(asked({ facts: factsWith({ list: true }) }))).toEqual({ no: "list" });
	});

	it.each([
		["a bounce, which has no envelope sender", ""],
		["an empty sender in brackets", "<>"],
		["something that is not an address", "ada"],
		["two addresses", "ada@sender.test, grace@sender.test"],
		["an address with a name", "Ada <ada@sender.test>"],
		["the mailbox itself", "Desk@Example.com"],
		["the mail system", "MAILER-DAEMON@sender.test"],
		["the owner of a list", "owner-news@sender.test"],
		["the door of a list", "news-request@sender.test"],
	])("never answers %s", (_what, envelopeFrom) => {
		expect(replyOwed(asked({ envelopeFrom }))).toEqual({ no: "no_sender" });
	});

	it("never answers the mailbox under a tag: routing delivers it to the mailbox", () => {
		expect(
			replyOwed(
				asked({ envelopeFrom: "Desk+Away@Example.com", envelopeRoutesTo: "desk@example.com" }),
			),
		).toEqual({ no: "no_sender" });
		// Another mailbox, under a tag or not, is someone to answer.
		expect(
			replyOwed(
				asked({ envelopeFrom: "team+a@example.com", envelopeRoutesTo: "team@example.com" }),
			),
		).toEqual({ to: "team+a@example.com" });
		expect(replyOwed(asked({ envelopeRoutesTo: null }))).toEqual({ to: "ada@sender.test" });
	});

	it("names a sender in one form, whatever form the envelope gave it in", () => {
		// The address a reply goes to is the address the seven days are counted for.
		const composed = "jos\u00e9@sender.test";
		const decomposed = " JOSE\u0301@Sender.test ";
		expect(replySender(decomposed)).toBe(composed);
		expect(replyOwed(asked({ envelopeFrom: decomposed }))).toEqual({ to: composed });
	});

	it("answers one sender once in seven days", () => {
		const since = (ms: number) => replyOwed(asked({ lastAnsweredAt: NOW - ms }));
		expect(since(0)).toEqual({ no: "recent" });
		expect(since(6 * DAY)).toEqual({ no: "recent" });
		expect(since(7 * DAY - 1)).toEqual({ no: "recent" });
		expect(since(7 * DAY)).toEqual({ to: "ada@sender.test" });
	});

	it("stops at its own caps, and when the mailbox has no room", () => {
		expect(replyOwed(asked({ lastHour: AUTO_REPLY.perHour - 1 }))).toEqual({
			to: "ada@sender.test",
		});
		expect(replyOwed(asked({ lastHour: AUTO_REPLY.perHour }))).toEqual({ no: "cap" });
		expect(replyOwed(asked({ lastDay: AUTO_REPLY.perDay }))).toEqual({ no: "cap" });
		expect(replyOwed(asked({ room: false }))).toEqual({ no: "cap" });
	});

	describe("with the choice to answer only known senders (ADR-0023)", () => {
		const KNOWN_ONLY: AutoReply = { ...REPLY, knownSendersOnly: true };
		/** A question whose mailbox knows `known`, and the addresses it was asked about. */
		const knowing = (known: string[], over: Partial<ReplyQuestion> = {}) => {
			const askedAbout: string[] = [];
			const question = asked({
				reply: KNOWN_ONLY,
				isKnown: (address) => {
					askedAbout.push(address);
					return known.includes(address);
				},
				...over,
			});
			return { owed: replyOwed(question), askedAbout };
		};

		it("never answers an envelope sender the mailbox has not written to", () => {
			expect(knowing([])).toEqual({ owed: { no: "not_known" }, askedAbout: ["ada@sender.test"] });
			expect(knowing(["grace@sender.test"]).owed).toEqual({ no: "not_known" });
		});

		it("answers an envelope sender the mailbox has written to", () => {
			expect(knowing(["ada@sender.test"])).toEqual({
				owed: { to: "ada@sender.test" },
				askedAbout: ["ada@sender.test"],
			});
		});

		it("never answers a stranger's envelope sender because the From of the message is known", () => {
			// The From, Reply-To and Cc are the stranger's to write; the reply goes to the envelope
			// sender, so only that is asked. A known From is no licence.
			expect(
				knowing(["ada@sender.test"], {
					envelopeFrom: "bounce@stranger.test",
					envelopeRoutesTo: null,
					facts: factsWith({ recipients: ["desk@example.com", "ada@sender.test"] }),
				}),
			).toEqual({ owed: { no: "not_known" }, askedAbout: ["bounce@stranger.test"] });
		});

		it("asks once, with exactly the address the reply goes to", () => {
			// The envelope gives the address in another form and case; the one asked is the one answered.
			const decomposed = " JOSE\u0301@Sender.test ";
			const composed = "jos\u00e9@sender.test";
			expect(knowing([composed], { envelopeFrom: decomposed })).toEqual({
				owed: { to: composed },
				askedAbout: [composed],
			});
			// A tag is not folded away: the reply goes to the exact address, so that is asked.
			expect(
				knowing(["ada@sender.test"], {
					envelopeFrom: "ada+news@sender.test",
					envelopeRoutesTo: null,
				}),
			).toEqual({ owed: { no: "not_known" }, askedAbout: ["ada+news@sender.test"] });
		});

		it("stands after the sender and the block list, and before the seven days and the caps", () => {
			// What is refused before it is refused for its own reason, and nothing is asked.
			expect(knowing(["ada@sender.test"], { envelopeFrom: "" })).toEqual({
				owed: { no: "no_sender" },
				askedAbout: [],
			});
			expect(knowing([], { blocked: ["@sender.test"] })).toEqual({
				owed: { no: "filed_away" },
				askedAbout: [],
			});
			expect(knowing([], { reply: { ...KNOWN_ONLY, isEnabled: false } })).toEqual({
				owed: { no: "off" },
				askedAbout: [],
			});
			// A stranger is refused as unknown even when the seven days or the caps would refuse too.
			expect(knowing([], { lastAnsweredAt: NOW }).owed).toEqual({ no: "not_known" });
			expect(knowing([], { room: false }).owed).toEqual({ no: "not_known" });
			// A known sender still meets them.
			expect(knowing(["ada@sender.test"], { lastAnsweredAt: NOW }).owed).toEqual({ no: "recent" });
			expect(knowing(["ada@sender.test"], { room: false }).owed).toEqual({ no: "cap" });
		});

		it("only narrows: when everyone is known, every case answers as it does with the choice off", () => {
			const cases: Partial<ReplyQuestion>[] = [
				{},
				{ outcome: { place: "spam", blocked: false } },
				{ facts: factsWith({ autoSubmitted: "auto-replied" }) },
				{ facts: factsWith({ list: true }) },
				{ facts: factsWith({ recipients: [] }) },
				{ envelopeFrom: "MAILER-DAEMON@sender.test" },
				{ blocked: ["ada@sender.test"] },
				{ lastAnsweredAt: NOW },
				{ lastDay: AUTO_REPLY.perDay },
			];
			for (const over of cases) {
				const off = replyOwed(asked(over));
				const on = replyOwed(asked({ ...over, reply: KNOWN_ONLY, isKnown: () => true }));
				expect(on, JSON.stringify(over)).toEqual(off);
			}
		});
	});
});

describe("the request of PUT …/auto-reply (rule D2)", () => {
	const body = {
		isEnabled: true,
		fromDate: "2026-12-01T09:00:00+03:00",
		toDate: "2026-12-10T09:00:00Z",
		subject: " Away\r\nBcc: x@y.test ",
		textBody: "Back on the tenth.",
		htmlBody: null,
	};

	it("takes the object of the record, with its dates in one form and its subject on one line", () => {
		expect(parseAutoReply(body)).toEqual({
			reply: {
				isEnabled: true,
				fromDate: "2026-12-01T06:00:00.000Z",
				toDate: "2026-12-10T09:00:00.000Z",
				subject: "Away Bcc: x@y.test",
				textBody: "Back on the tenth.",
				htmlBody: null,
				knownSendersOnly: false,
			},
		});
		expect(
			parseAutoReply({ ...body, isEnabled: false, subject: " ", textBody: " ", fromDate: null }),
		).toMatchObject({ reply: { isEnabled: false, subject: null, textBody: null, fromDate: null } });
		expect(parseAutoReply({ ...body, subject: null })).toMatchObject({ reply: { subject: null } });
	});

	it("takes the choice to answer only known senders, and reads it as off when it is left out", () => {
		expect(parseAutoReply({ ...body, knownSendersOnly: true })).toMatchObject({
			reply: { knownSendersOnly: true },
		});
		expect(parseAutoReply({ ...body, knownSendersOnly: false })).toMatchObject({
			reply: { knownSendersOnly: false },
		});
		expect(parseAutoReply(body)).toMatchObject({ reply: { knownSendersOnly: false } });
	});

	it.each([
		["nothing", null],
		["a key it does not know", { ...body, forwardTo: "x@y.test" }],
		["a missing key", { isEnabled: true }],
		["a beginning that is not a date", { ...body, fromDate: "soon" }],
		["an end that is not a date", { ...body, toDate: "later" }],
		["an end before its beginning", { ...body, toDate: "2026-11-30T00:00:00Z" }],
		["an end at its beginning", { ...body, toDate: "2026-12-01T06:00:00Z" }],
		["a subject over its length", { ...body, subject: "s".repeat(AUTO_REPLY.subject + 1) }],
		["a text over its length", { ...body, textBody: "t".repeat(AUTO_REPLY.text + 1) }],
		["an HTML body over its length", { ...body, htmlBody: "h".repeat(AUTO_REPLY.html + 1) }],
		["a flag that is not one", { ...body, isEnabled: "yes" }],
		["a choice of known senders that is not one", { ...body, knownSendersOnly: "yes" }],
		["a choice of known senders that is null", { ...body, knownSendersOnly: null }],
	])("refuses %s", (_what, given) => {
		expect(parseAutoReply(given)).toEqual({ refused: "invalid" });
	});

	it("takes a text and an HTML body together only when the text is the text of the HTML", () => {
		const html = "<p>Away until <b>Monday</b>.</p><p>Back soon.</p>";
		expect(
			parseAutoReply({ ...body, textBody: "Away until Monday.\n\nBack soon.", htmlBody: html }),
		).toMatchObject({
			reply: { htmlBody: html },
		});
		expect(
			parseAutoReply({ ...body, textBody: "Away until Monday. Back soon.", htmlBody: html }),
		).toMatchObject({
			reply: { htmlBody: html },
		});
		expect(parseAutoReply({ ...body, textBody: "I am here.", htmlBody: html })).toEqual({
			refused: "invalid",
		});
		expect(parseAutoReply({ ...body, textBody: "Away until Monday.", htmlBody: html })).toEqual({
			refused: "invalid",
		});
	});

	it("refuses to turn on a reply that says nothing", () => {
		expect(parseAutoReply({ ...body, textBody: "  ", htmlBody: null })).toEqual({
			refused: "empty",
		});
		expect(parseAutoReply({ ...body, textBody: null, htmlBody: "<p>Away</p>" })).toMatchObject({
			reply: { htmlBody: "<p>Away</p>" },
		});
	});
});
