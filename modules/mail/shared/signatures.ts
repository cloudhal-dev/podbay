// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A mailbox's signatures (ADR-0022): a list kept in its settings, one chosen for new messages
 * and one for answers (a reply, a reply to all and a forward). Two keys of the settings hold
 * them, `signatures` and `signatureFor`; the one signature a mailbox had before, `signature`, is
 * read as the new form and no longer written (decision 6).
 *
 * The strict half, what a save may carry, is `./signatures-schema.ts`, loaded by the Worker
 * only. This half is what both sides read.
 */

/** Chosen in ADR-0022, decision 4. */
export const SIGNATURE_LIMITS = {
	/** Signatures in one mailbox. */
	count: 10,
	/** Characters in a name. */
	name: 60,
	/** Characters of HTML in a body. */
	html: 4000,
} as const;

export interface Signature {
	readonly id: string;
	/** May be empty; the app then shows its own word for "Signature". */
	readonly name: string;
	/** As the manager wrote it: cleaned when the app puts it into a message (decision 10). */
	readonly html: string;
}

/** The signature each kind of message starts with, by its id, or `null` for none. */
export interface SignatureFor {
	readonly new: string | null;
	/** A reply, a reply to all and a forward. */
	readonly answer: string | null;
}

export interface MailboxSignatures {
	readonly signatures: readonly Signature[];
	readonly signatureFor: SignatureFor;
}

export const NO_SIGNATURE_FOR: SignatureFor = { new: null, answer: null };

const SIGNATURE_ID = /^[0-9a-f]{16}$/;

/** Whether a value has the shape of a signature's id. An id is opaque. */
export function isSignatureId(value: unknown): value is string {
	return typeof value === "string" && SIGNATURE_ID.test(value);
}

/** A new signature's id: sixteen characters, made by the Worker when a signature is added. */
export function newSignatureId(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(8));
	return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The id the one signature of an older mailbox is read with. It is always the same, so a save
 * made on what was read names a signature the Worker knows.
 */
export const ONE_SIGNATURE_ID = "0000000000000000";

/** How many characters a text has, as a person counts them. */
export const charactersOf = (text: string): number => [...text].length;

/** The five characters that end text in HTML, as the app has always escaped a text signature. */
function escaped(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

/**
 * The one signature an older mailbox stored, `{ enabled, text, html? }`, in the new form: one
 * signature with an empty name and its HTML (the text escaped when there is no HTML), chosen for
 * both kinds when it was on and for neither when it was off. One with no words is no signature:
 * the app never put an empty one into a message.
 */
function fromOne(one: unknown): MailboxSignatures {
	const old = (one ?? {}) as { enabled?: unknown; text?: unknown; html?: unknown };
	const html =
		typeof old.html === "string" && old.html !== ""
			? old.html
			: typeof old.text === "string"
				? escaped(old.text)
				: "";
	if (html === "") return { signatures: [], signatureFor: NO_SIGNATURE_FOR };
	const chosen = old.enabled === true ? ONE_SIGNATURE_ID : null;
	return {
		signatures: [{ id: ONE_SIGNATURE_ID, name: "", html }],
		signatureFor: { new: chosen, answer: chosen },
	};
}

/**
 * A mailbox's signatures, whichever form its settings hold. The new form was checked when it
 * was saved; what does not have its shape is left out here all the same, and a default that
 * names no signature of the list is none.
 */
export function signaturesOf(settings: unknown): MailboxSignatures {
	const given = (settings ?? {}) as {
		signatures?: unknown;
		signatureFor?: unknown;
		signature?: unknown;
	};
	if (!Array.isArray(given.signatures)) {
		return given.signature === undefined
			? { signatures: [], signatureFor: NO_SIGNATURE_FOR }
			: fromOne(given.signature);
	}
	const signatures: Signature[] = [];
	for (const one of given.signatures as unknown[]) {
		const sig = (one ?? {}) as { id?: unknown; name?: unknown; html?: unknown };
		if (!isSignatureId(sig.id) || typeof sig.name !== "string" || typeof sig.html !== "string") {
			continue;
		}
		signatures.push({ id: sig.id, name: sig.name, html: sig.html });
	}
	const ids = new Set(signatures.map((sig) => sig.id));
	const chosen = (given.signatureFor ?? {}) as { new?: unknown; answer?: unknown };
	const known = (id: unknown): string | null => (typeof id === "string" && ids.has(id) ? id : null);
	return { signatures, signatureFor: { new: known(chosen.new), answer: known(chosen.answer) } };
}

/**
 * Settings with their signatures in the new form, and without the old key: what the Worker
 * shows and what it writes.
 */
export function withSignatures(
	settings: Record<string, unknown>,
	signatures: MailboxSignatures,
): Record<string, unknown> {
	const { signature: _old, ...rest } = settings;
	return {
		...rest,
		signatures: signatures.signatures,
		signatureFor: signatures.signatureFor,
	};
}
