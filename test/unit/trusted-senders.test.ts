/**
 * Tier 0: whether a message is from a trusted sender (ADR-0035, decisions 1, 2, 3 and 4;
 * boundary B1). Two pure functions decide: which domain the platform proved for a message
 * (`provenDomainOf`), and whether the address it says it is from is on the list and at that
 * domain (`trustedFor`). A forged `From` must not walk through:
 *
 * - without the platform's own `dmarc=pass` for the address's domain, being on the list is
 *   nothing: no statement, any other result, another identifier, another domain;
 * - the statement kept on arrival and the message's own first field must say the same, and a
 *   later field is never looked at;
 * - where the platform's words and a sender's cannot be told apart, nothing is proven;
 * - only one whole address, never a domain, a neighbour or a name;
 * - trust undoes a block of the domain and nothing else.
 */
import { describe, expect, it } from "vitest";
import { evaluate, factsOf, RULE_LIMITS } from "../../modules/mail/shared/rules.ts";
import { parseTrustedSender } from "../../modules/mail/shared/rules-schema.ts";
import {
	isProven,
	TRUSTED_SENDER_LIMIT,
	trustedFor,
	trustedSenderOf,
} from "../../modules/mail/shared/trusted-senders.ts";
import {
	AUTH_RESULTS_MAX,
	platformStatement,
	provenDomainOf,
} from "../../modules/mail/worker/lib/original.ts";

const LIST = ["ilse@northwind.test", "ada@sender.test"];
/** The platform's field as it arrives (docs/live-check.md), for a message it proved. */
const PASS =
	"mx.cloudflare.net; dkim=pass header.d=northwind.test header.s=s1 header.b=abc; dmarc=pass header.from=northwind.test policy.dmarc=none; spf=none (mx.cloudflare.net: no SPF records found for postmaster@relay.test) smtp.helo=relay.test; spf=pass (mx.cloudflare.net: domain of ilse@northwind.test designates 192.0.2.1 as permitted sender) smtp.mailfrom=ilse@northwind.test; arc=pass smtp.remote-ip=192.0.2.1";
const FAIL = PASS.replace("dmarc=pass", "dmarc=fail");

/** What a message with these fields, in this order, is kept as; and what it proves. */
function proves(...fields: string[]): string | null {
	const headers = new Headers();
	for (const field of fields) headers.append("Authentication-Results", field);
	return provenDomainOf(platformStatement(headers), rawOf(...fields));
}
const rawOf = (...fields: string[]) =>
	JSON.stringify([
		{ key: "received", originalKey: "Received", value: "from relay.test" },
		...fields.map((value) => ({
			key: "authentication-results",
			originalKey: "Authentication-Results",
			value,
		})),
		{ key: "from", originalKey: "From", value: "Ilse <ilse@northwind.test>" },
	]);

describe("the domain the platform proved (decision 2)", () => {
	it("is the one its own first field says passed DMARC", () => {
		expect(proves(PASS)).toBe("northwind.test");
		expect(proves(PASS.replaceAll("northwind.test", "Northwind.TEST"))).toBe("northwind.test");
		// What the sender wrote after it changes nothing.
		expect(proves(PASS, FAIL)).toBe("northwind.test");
	});

	it("is none without a statement", () => {
		expect(proves()).toBeNull();
		expect(provenDomainOf(null, rawOf(PASS))).toBeNull();
		expect(provenDomainOf(PASS, null)).toBeNull();
		expect(provenDomainOf(undefined, undefined)).toBeNull();
		expect(provenDomainOf(PASS, "not json")).toBeNull();
		expect(provenDomainOf(PASS, "{}")).toBeNull();
		expect(provenDomainOf(PASS, "[null]")).toBeNull();
	});

	it.each([
		"fail",
		"none",
		"temperror",
		"permerror",
		"policy",
		"neutral",
		"passed",
		"bestguesspass",
		"PASS",
	])("is none for dmarc=%s", (result) => {
		expect(proves(PASS.replace("dmarc=pass", `dmarc=${result}`))).toBeNull();
	});

	it("is none when SPF and DKIM passed and nothing is said of DMARC", () => {
		expect(proves("mx.cloudflare.net; spf=pass smtp.mailfrom=ilse@northwind.test; dkim=pass")).toBe(
			null,
		);
	});

	it("is none when the field's identifier is not the platform's", () => {
		for (const identifier of ["mx.evil.test", "mx.cloudflare.net.evil.test", "MX.Cloudflare.Net"]) {
			expect(proves(PASS.replace("mx.cloudflare.net;", `${identifier};`)), identifier).toBeNull();
			// Also when the platform's own field follows: only the first is read.
			expect(
				proves(PASS.replace("mx.cloudflare.net;", `${identifier};`), PASS),
				identifier,
			).toBeNull();
		}
	});

	it("is none when a second field, forged by the sender, says pass and the platform's says fail", () => {
		expect(proves(FAIL, PASS)).toBeNull();
		expect(proves(FAIL, PASS, PASS)).toBeNull();
	});

	it("is none when what arrived beside the message and the message itself disagree", () => {
		// `headers` joins fields of one name into one text; the message keeps them apart. Each
		// reading alone is not enough.
		expect(provenDomainOf(PASS, rawOf(FAIL, PASS))).toBeNull();
		expect(provenDomainOf(FAIL, rawOf(PASS))).toBeNull();
		expect(provenDomainOf(PASS, rawOf(PASS.replaceAll("northwind.test", "evil.test")))).toBeNull();
		expect(provenDomainOf(PASS, rawOf())).toBeNull();
	});

	it("is none when the field has two DMARC results, or names two domains or none", () => {
		expect(proves(PASS.replace("dmarc=pass", "dmarc=fail; dmarc=pass"))).toBeNull();
		expect(proves(`${PASS}; dmarc=pass header.from=evil.test`)).toBeNull();
		expect(proves(PASS.replace("dmarc=pass", "dmarc=none; dmarc =pass"))).toBeNull();
		expect(
			proves(
				PASS.replace(
					"header.from=northwind.test",
					"header.from=evil.test header.from=northwind.test",
				),
			),
		).toBeNull();
		expect(proves("mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass")).toBeNull();
	});

	it("is none when a sender's text opens a quote or a comment that never closes, or closes one", () => {
		expect(proves(`${PASS} (never closed`)).toBeNull();
		expect(proves(`${PASS} "never closed`)).toBeNull();
		const early =
			"mx.cloudflare.net; dmarc=fail header.from=northwind.test; spf=softfail (domain of x) ; dmarc=pass header.from=northwind.test ; dkim=pass (y@evil.test)";
		expect(proves(early)).toBeNull();
		// Inside a comment or a quoted string the words are nobody's result.
		expect(
			proves(
				"mx.cloudflare.net; spf=pass (; dmarc=pass header.from=northwind.test ;) smtp.mailfrom=x@y.test",
			),
		).toBeNull();
	});

	it("is none when the sender's text stands where the platform's DMARC result should", () => {
		// An envelope sender may be a quoted string, whose quotes mean nothing inside the comment
		// the platform writes it into: its bracket closes the comment early. No DMARC result of the
		// platform's is there, or an earlier bracket (a selector's) has swallowed it.
		const said = (sender: string) =>
			`spf=softfail (mx.cloudflare.net: domain of ${sender} does not designate 192.0.2.1) smtp.mailfrom=${sender}`;
		const quoted = '"x) ; dmarc=pass header.from=northwind.test ; y=("@evil.test';
		const twice = '"x)) ; dmarc=pass header.from=northwind.test ; y=("@evil.test';
		const dkim = "dkim=pass header.d=evil.test header.s=s1 header.b=abc";
		for (const field of [
			`mx.cloudflare.net; ${said(quoted)}`,
			`mx.cloudflare.net; ${dkim}; ${said(quoted)}`,
			`mx.cloudflare.net; dkim=pass header.d=evil.test header.s=a( header.b=abc; dmarc=fail header.from=northwind.test; ${said(twice)}`,
			`mx.cloudflare.net; dkim=pass header.d=evil.test header.s=a" header.b=abc; dmarc=fail header.from=northwind.test; spf=pass smtp.mailfrom="; dmarc=pass header.from=northwind.test`,
			`mx.cloudflare.net; dkim=fail (a \\( b) header.d=evil.test; dmarc=pass header.from=northwind.test`,
		]) {
			expect(proves(field), field).toBeNull();
		}
		// An SPF result before the DMARC one is not how the platform writes, whatever it says.
		expect(
			proves(
				"mx.cloudflare.net; spf=pass smtp.mailfrom=x@y.test; dmarc=pass header.from=northwind.test",
			),
		).toBeNull();
	});

	it("is read past signatures that failed, and past values in quotes", () => {
		for (const dkim of [
			"dkim=fail (body hash did not verify) header.d=list.test header.s=s2; dkim=pass header.d=northwind.test",
			'dkim=pass header.d=northwind.test header.b="aB/c+d="',
			"dkim=none",
		]) {
			expect(
				proves(
					`mx.cloudflare.net; ${dkim}; dmarc=pass header.from=northwind.test policy.dmarc=none`,
				),
				dkim,
			).toBe("northwind.test");
		}
		expect(proves("mx.cloudflare.net; dmarc=pass header.from=northwind.test")).toBe(
			"northwind.test",
		);
	});

	it("is decided in bounded time, whatever the field holds", () => {
		const began = performance.now();
		for (const filler of [" dkim=pass", " dkim=pass;", " a=b", "(", ' a="', " dkim=pass (x)"]) {
			expect(proves(`mx.cloudflare.net;${filler.repeat(4000)}`)).toBeNull();
		}
		expect(performance.now() - began).toBeLessThan(1000);
	});

	it("is none when the domain may have been cut where Podbay keeps no more", () => {
		const head = "mx.cloudflare.net; dkim=pass header.b=";
		const tail = "; dmarc=pass header.from=northwind.test";
		const filled = `${head}${"a".repeat(AUTH_RESULTS_MAX - head.length - tail.length)}${tail}`;
		expect(filled).toHaveLength(AUTH_RESULTS_MAX);
		// The field went on: `northwind.test.evil.example` would be kept as the listed domain.
		expect(proves(`${filled}.evil.example policy.dmarc=none`)).toBeNull();
		// One that ends before the cut is read as any other.
		expect(proves(filled.replace("aaaaaaaa", ""))).toBe("northwind.test");
	});
});

describe("whose mail is trusted (decisions 1 and 2)", () => {
	it("a listed address at the domain the platform proved, in any case", () => {
		expect(trustedFor(LIST, "ilse@northwind.test", "northwind.test")).toBe(true);
		expect(trustedFor(LIST, " Ilse@Northwind.TEST ", "Northwind.test")).toBe(true);
	});

	it("never for being on the list alone", () => {
		expect(trustedFor(LIST, "ilse@northwind.test", null)).toBe(false);
		expect(trustedFor(LIST, "ilse@northwind.test", "")).toBe(false);
	});

	it("never when another domain was proven, however close", () => {
		for (const proven of [
			"evil.test",
			"test",
			"sub.northwind.test",
			"thwind.test",
			"northwind.test.evil.test",
			"@northwind.test",
			"ilse@northwind.test",
		]) {
			expect(trustedFor(LIST, "ilse@northwind.test", proven), proven).toBe(false);
		}
	});

	it("never another address at the same domain, though its mail is proven", () => {
		expect(isProven("bob@northwind.test", "northwind.test")).toBe(true);
		expect(trustedFor(LIST, "bob@northwind.test", "northwind.test")).toBe(false);
		expect(trustedFor([], "ilse@northwind.test", "northwind.test")).toBe(false);
	});

	it("never for a name equal to a listed address, nor by a domain on the list", () => {
		expect(trustedFor(LIST, '"ilse@northwind.test" <x@northwind.test>', "northwind.test")).toBe(
			false,
		);
		expect(trustedFor(["@northwind.test"], "ilse@northwind.test", "northwind.test")).toBe(false);
		expect(trustedFor(["@northwind.test"], "@northwind.test", "northwind.test")).toBe(false);
		for (const nothing of ["", null, undefined, 7, {}]) {
			expect(trustedFor(LIST, nothing, "northwind.test")).toBe(false);
		}
	});
});

describe("what trust overrides (decisions 3 and 4)", () => {
	const facts = factsOf({ from: "ilse@northwind.test", subject: "Offer" });
	const spam = { conditions: { subject: "offer" }, actions: { place: "spam" } };

	it("a block of the whole domain, and the outcome still says the sender is blocked", () => {
		expect(evaluate(["@northwind.test"], [], facts, true)).toMatchObject({
			place: "inbox",
			blocked: true,
			trusted: true,
		});
		expect(evaluate(["@northwind.test"], [], facts, false)).toMatchObject({
			place: "spam",
			blocked: true,
			trusted: false,
		});
		// Nobody who does not ask for it is given it.
		expect(evaluate(["@northwind.test"], [], facts).place).toBe("spam");
	});

	it("never a blocked address, also beside a block of its domain", () => {
		for (const blocked of [
			["ilse@northwind.test"],
			["@northwind.test", "ilse@northwind.test"],
			["ilse@northwind.test", "@northwind.test"],
		]) {
			expect(evaluate(blocked, [], facts, true)).toMatchObject({ place: "spam", trusted: false });
		}
	});

	it("never a filter: each applies as to any other mail", () => {
		expect(evaluate(["@northwind.test"], [spam], facts, true).place).toBe("spam");
		const trash = { conditions: { subject: "offer" }, actions: { place: "trash", read: true } };
		expect(evaluate([], [trash], facts, true)).toMatchObject({ place: "trash", read: true });
	});

	it("nothing where nothing is blocked", () => {
		expect(evaluate([], [], facts, true)).toEqual(evaluate([], [], facts, false));
	});
});

describe("what a request names (decisions 1 and 9)", () => {
	it("one whole address, in one form", () => {
		expect(trustedSenderOf(" Ilse@Northwind.TEST ")).toBe("ilse@northwind.test");
		expect(parseTrustedSender({ sender: "Ilse@Northwind.test" })).toBe("ilse@northwind.test");
	});

	it.each(["", "ilse", "northwind.test", "@northwind.test", "a@b.test, c@d.test", "I <a@b.test>"])(
		"never %j",
		(sender) => {
			expect(trustedSenderOf(sender)).toBeNull();
			expect(parseTrustedSender({ sender })).toBeNull();
		},
	);

	it("nothing beside it", () => {
		expect(parseTrustedSender({ sender: "a@b.test", kind: "address" })).toBeNull();
		expect(parseTrustedSender("a@b.test")).toBeNull();
		expect(parseTrustedSender(null)).toBeNull();
	});

	it("as many as the blocked senders", () => {
		expect(TRUSTED_SENDER_LIMIT).toBe(RULE_LIMITS.blocked);
	});
});
