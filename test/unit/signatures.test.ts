/**
 * Tier 0: a mailbox's signatures (ADR-0022).
 *
 * - the one signature an older mailbox stored is read as the new form, and the new form drops it;
 * - a save's signatures are held to the schema: ten at most, a name of 60 characters, a body of
 *   4,000, no key or field it does not know, an id only the Worker made, a default that names a
 *   signature of the list;
 * - a signature put into a message is cleaned (no script, no handler, no `javascript:` link) and
 *   is one marked block, which another replaces whole and None takes out; the quoted text and
 *   the rest of the body are left as they were, and a block inside quoted text is never touched.
 *
 * The route's half (who may save, the 409, the 400 that changes nothing) is proven in
 * test/workerd/signatures.test.ts.
 */
import createDOMPurify from "dompurify";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
	choosingDefaults,
	deletingSignature,
	type SignatureTools,
	sameWords,
	savingSignature,
	signatureBlock,
	startingSignature,
	withSignature,
} from "../../modules/mail/app/lib/signatures.ts";
import {
	isSignatureId,
	newSignatureId,
	ONE_SIGNATURE_ID,
	SIGNATURE_LIMITS,
	signaturesOf,
	withSignatures,
} from "../../modules/mail/shared/signatures.ts";
import { parseSignatures } from "../../modules/mail/shared/signatures-schema.ts";

const dom = new JSDOM("");
const purify = createDOMPurify(dom.window as unknown as Window & typeof globalThis);
const tools: SignatureTools = {
	sanitize: (html, config) => purify.sanitize(html, config) as unknown as string,
	parse: (html) => new dom.window.DOMParser().parseFromString(html, "text/html"),
};

const A = "aaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbb";
const stored = {
	signatures: [
		{ id: A, name: "Short", html: "<p>Ayşe</p>" },
		{ id: B, name: "Long", html: "<p>Ayşe, Support</p>" },
	],
	signatureFor: { new: A, answer: B },
};

describe("the one signature of an older mailbox", () => {
	it("is read as one signature with an empty name, chosen for both kinds when it was on", () => {
		expect(signaturesOf({ signature: { enabled: true, text: "", html: "<b>Hi</b>" } })).toEqual({
			signatures: [{ id: ONE_SIGNATURE_ID, name: "", html: "<b>Hi</b>" }],
			signatureFor: { new: ONE_SIGNATURE_ID, answer: ONE_SIGNATURE_ID },
		});
	});

	it("is chosen for neither when it was off", () => {
		expect(signaturesOf({ signature: { enabled: false, text: "Regards" } })).toEqual({
			signatures: [{ id: ONE_SIGNATURE_ID, name: "", html: "Regards" }],
			signatureFor: { new: null, answer: null },
		});
	});

	it("has its text escaped when there is no HTML, as the app did", () => {
		const read = signaturesOf({ signature: { enabled: true, text: '<A & B\'s "team">' } });
		expect(read.signatures[0]?.html).toBe("&lt;A &amp; B&#39;s &quot;team&quot;&gt;");
	});

	it("is no signature when it has no words, as a new mailbox's was", () => {
		expect(signaturesOf({ signature: { enabled: false, text: "" } })).toEqual({
			signatures: [],
			signatureFor: { new: null, answer: null },
		});
		expect(signaturesOf({ fromName: "Team" }).signatures).toEqual([]);
	});

	it("is left out once the new form is there, and the new form drops the old key", () => {
		const both = { ...stored, signature: { enabled: true, text: "Old" } };
		expect(signaturesOf(both)).toEqual(stored);
		const shown = withSignatures({ fromName: "Team", ...both }, signaturesOf(both));
		expect(shown).toEqual({ fromName: "Team", ...stored });
		expect("signature" in shown).toBe(false);
	});
});

describe("the new form as it is read", () => {
	it("leaves out what does not have its shape, and a default that names no signature is none", () => {
		const read = signaturesOf({
			signatures: [stored.signatures[0], { id: "nope", name: "x", html: "y" }, null],
			signatureFor: { new: B, answer: A },
		});
		expect(read).toEqual({
			signatures: [stored.signatures[0]],
			signatureFor: { new: null, answer: A },
		});
	});

	it("makes ids of sixteen characters", () => {
		const id = newSignatureId();
		expect(isSignatureId(id)).toBe(true);
		expect(id).toHaveLength(16);
		expect(isSignatureId(ONE_SIGNATURE_ID)).toBe(true);
	});
});

describe("what a save may carry", () => {
	const save = (signatures: unknown, signatureFor: unknown = { new: null, answer: null }) =>
		parseSignatures({ fromName: "Team", signatures, signatureFor }, stored);
	const many = (count: number) =>
		Array.from({ length: count }, (_, i) => ({ name: `Sig ${i}`, html: "<p>x</p>" }));

	it("keeps the ids the Worker made and gives a new signature one", () => {
		const parsed = save([stored.signatures[1], { name: "  New one  ", html: "<p>New</p>" }], {
			new: B,
			answer: null,
		});
		expect(parsed?.signatures[0]).toEqual(stored.signatures[1]);
		expect(parsed?.signatures[1]?.name).toBe("New one");
		expect(isSignatureId(parsed?.signatures[1]?.id)).toBe(true);
		expect([A, B]).not.toContain(parsed?.signatures[1]?.id);
		expect(parsed?.signatureFor).toEqual({ new: B, answer: null });
	});

	it("takes ten and refuses eleven", () => {
		expect(save(many(SIGNATURE_LIMITS.count))?.signatures).toHaveLength(10);
		expect(save(many(SIGNATURE_LIMITS.count + 1))).toBeNull();
	});

	it("takes a name of 60 characters and a body of 4,000, and refuses one more", () => {
		const name = "ş".repeat(60);
		const html = "ğ".repeat(4000);
		expect(save([{ name, html }])).not.toBeNull();
		expect(save([{ name: `${name}x`, html }])).toBeNull();
		expect(save([{ name, html: `${html}x` }])).toBeNull();
	});

	it("refuses a field or a key it does not know", () => {
		expect(save([{ name: "a", html: "b", style: "x" }])).toBeNull();
		expect(save([{ name: "a", html: "b" }], { new: null, answer: null, reply: null })).toBeNull();
		expect(save([{ name: "a" }])).toBeNull();
		expect(save("not a list")).toBeNull();
		// A list without the defaults, and defaults without a list.
		expect(parseSignatures({ signatures: [] }, stored)).toBeNull();
		expect(parseSignatures({ signatureFor: { new: null, answer: null } }, stored)).toBeNull();
	});

	it("refuses an id the Worker did not make, and two with one id", () => {
		expect(save([{ id: "cccccccccccccccc", name: "a", html: "b" }])).toBeNull();
		expect(save([{ id: "short", name: "a", html: "b" }])).toBeNull();
		expect(save([stored.signatures[0], stored.signatures[0]])).toBeNull();
	});

	it("refuses a default that names no signature of the list", () => {
		expect(save([stored.signatures[0]], { new: B, answer: null })).toBeNull();
		expect(save([], { new: A, answer: null })).toBeNull();
	});

	it("reads a save in the old form as the stored old form is read, and one with neither as none", () => {
		expect(parseSignatures({ signature: { enabled: true, text: "Regards" } }, {})).toEqual({
			signatures: [{ id: ONE_SIGNATURE_ID, name: "", html: "Regards" }],
			signatureFor: { new: ONE_SIGNATURE_ID, answer: ONE_SIGNATURE_ID },
		});
		expect(
			parseSignatures({ signature: { enabled: true, text: "x".repeat(4001) } }, {}),
		).toBeNull();
		expect(parseSignatures({ fromName: "Team" }, stored)).toEqual({
			signatures: [],
			signatureFor: { new: null, answer: null },
		});
	});
});

describe("a signature put into a message", () => {
	const hostile =
		'<p>Ayşe<script>alert(1)</script></p><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">site</a>';

	it("is cleaned of script, handlers and javascript: links, in one marked block", () => {
		const block = signatureBlock(hostile, tools);
		expect(block.startsWith('<div data-signature="">')).toBe(true);
		expect(block).not.toMatch(/script|onerror|javascript:/i);
		expect(block).toContain("Ayşe");
		const body = withSignature("<p>Hello</p>", hostile, "Forwarded message:", tools);
		expect(body).not.toMatch(/script|onerror|javascript:/i);
	});

	it("never holds a second mark inside its block", () => {
		const block = signatureBlock('<div data-signature="">Inner</div>', tools);
		expect(block.match(/data-signature/g)).toHaveLength(1);
	});

	it("is nothing when it has no words", () => {
		expect(signatureBlock("<script>x</script>", tools)).toBe("");
	});
});

describe("choosing a signature while writing", () => {
	const quote = "<blockquote><p>On Monday, ada@sender.test wrote:</p><p>Hi</p></blockquote>";
	const reply = `<p>My answer</p><div data-signature=""><p>Old</p></div><p></p>${quote}`;
	const choose = (body: string, html: string | null) =>
		withSignature(body, html, "Forwarded message:", tools);

	it("replaces the block whole and leaves the rest of the body as it was", () => {
		expect(choose(reply, "<p>New</p>")).toBe(
			`<p>My answer</p><div data-signature=""><p>New</p></div><p></p>${quote}`,
		);
	});

	it("takes it out for None, and puts it above the quoted text again", () => {
		const none = choose(reply, null);
		expect(none).toBe(`<p>My answer</p><p></p>${quote}`);
		expect(choose(none, "<p>Back</p>")).toBe(
			`<p>My answer</p><p></p><div data-signature=""><p>Back</p></div>${quote}`,
		);
	});

	it("puts it above a forwarded message", () => {
		const forward = "<p>See below</p><p><strong>Forwarded message:</strong><br>From: a</p>";
		expect(choose(forward, "<p>Me</p>")).toBe(
			'<p>See below</p><div data-signature=""><p>Me</p></div><p><strong>Forwarded message:</strong><br>From: a</p>',
		);
	});

	it("puts it under a new message, with a line to write on when there is nothing", () => {
		expect(choose("<p>Hello</p>", "<p>Me</p>")).toBe(
			'<p>Hello</p><div data-signature=""><p>Me</p></div>',
		);
		expect(choose("", "<p>Me</p>")).toBe('<p></p><div data-signature=""><p>Me</p></div>');
	});

	it("never touches a block inside quoted text", () => {
		const theirs = `<blockquote><p>Hi</p><div data-signature=""><p>Theirs</p></div></blockquote>`;
		const body = `<p>Mine</p>${theirs}`;
		expect(choose(body, "<p>Me</p>")).toBe(
			`<p>Mine</p><div data-signature=""><p>Me</p></div>${theirs}`,
		);
		expect(choose(body, null)).toBe(body);
		// Nor one after the quoted text begins, outside a quote: a forward's is the other's mail.
		const forwarded = `<p>Mine</p><p>Forwarded message: x</p><div data-signature=""><p>Theirs</p></div>`;
		expect(choose(forwarded, null)).toBe(forwarded);
	});
});

describe("the signature a message starts with", () => {
	it("is the one chosen for its kind, or none", () => {
		expect(startingSignature(stored, "new")?.id).toBe(A);
		expect(startingSignature(stored, "answer")?.id).toBe(B);
		expect(startingSignature({ ...stored, signatureFor: { new: null, answer: B } }, "new")).toBe(
			null,
		);
		expect(startingSignature(undefined, "new")).toBe(null);
	});
});

describe("the changes the settings make", () => {
	it("saves one in place, or adds one without an id", () => {
		const changed = savingSignature(stored, A, { name: "Renamed", html: "<p>R</p>" });
		expect(changed.signatures).toEqual([
			{ id: A, name: "Renamed", html: "<p>R</p>" },
			stored.signatures[1],
		]);
		const added = savingSignature(stored, null, { name: "Third", html: "<p>3</p>" });
		expect(added.signatures[2]).toEqual({ name: "Third", html: "<p>3</p>" });
		expect(added.signatureFor).toEqual(stored.signatureFor);
	});

	it("deletes one and a default that named it", () => {
		expect(deletingSignature(stored, A)).toEqual({
			signatures: [stored.signatures[1]],
			signatureFor: { new: null, answer: B },
		});
	});

	it("chooses defaults only among the signatures there are", () => {
		expect(choosingDefaults(stored, { new: B, answer: "gonegonegonegone" }).signatureFor).toEqual({
			new: B,
			answer: null,
		});
	});
});

describe("a message that began before the mailbox's signatures were read (ADR-0022, decision 7)", () => {
	it("is still as it began when only the editor's form of its body changed", () => {
		expect(sameWords("<p><br></p>", "<p></p>", tools)).toBe(true);
		expect(sameWords("", "<p></p>", tools)).toBe(true);
		const quoted = "<p><br></p><blockquote><p>A question.</p></blockquote>";
		expect(sameWords(quoted, "<p></p><blockquote>\n<p>A question.</p>\n</blockquote>", tools)).toBe(
			true,
		);
	});

	it("is not once a word was written in it", () => {
		expect(sameWords("<p>Hello</p>", "<p></p>", tools)).toBe(false);
		expect(
			sameWords(
				"<p>Thanks</p><blockquote><p>A question.</p></blockquote>",
				"<p></p><blockquote><p>A question.</p></blockquote>",
				tools,
			),
		).toBe(false);
	});
});
