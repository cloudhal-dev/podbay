// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The strict half of a mailbox's signatures (ADR-0022, decision 5): what a save of the settings
 * may carry under `signatures` and `signatureFor` (rule D2). A key, a field or a size it does not
 * know refuses the whole save; so does a default that names no signature of the list. The rest
 * of the settings has no schema yet.
 *
 * Only the Worker loads this module: the app takes its types from `./signatures.ts`, so the
 * schema library stays out of its bundle.
 */
import { z } from "zod";
import {
	charactersOf,
	isSignatureId,
	type MailboxSignatures,
	newSignatureId,
	SIGNATURE_LIMITS,
	type Signature,
	signaturesOf,
} from "./signatures";

/** A string is held to four times its characters first, so that a long one is not counted. */
const SignatureSchema = z.strictObject({
	/** A signature already stored keeps its id; one being added has none, and gets one. */
	id: z.string().max(64).optional(),
	name: z.string().max(SIGNATURE_LIMITS.name * 4),
	html: z.string().max(SIGNATURE_LIMITS.html * 4),
});

const chosen = z.union([z.null(), z.string().max(64)]);

const SignaturesSchema = z.strictObject({
	signatures: z.array(SignatureSchema).max(SIGNATURE_LIMITS.count),
	signatureFor: z.strictObject({ new: chosen, answer: chosen }),
});

/** The signatures a save carries, or `null` when the save is refused whole. */
export type ParsedSignatures = MailboxSignatures | null;

/**
 * The signatures a save of the settings carries, in the form that is stored. `stored` is what
 * the settings hold now, in either form: an id a save names must be one of theirs, so the
 * Worker alone makes an id. A save in the old form (`signature` alone) is read as the stored
 * old form is, and held to the same limits; a save with neither form has no signatures.
 */
export function parseSignatures(
	settings: Record<string, unknown>,
	stored: unknown,
): ParsedSignatures {
	if (!("signatures" in settings) && !("signatureFor" in settings)) {
		const read = signaturesOf({ signature: settings.signature });
		return read.signatures.every(withinLimits) ? read : null;
	}
	const parsed = SignaturesSchema.safeParse({
		signatures: settings.signatures,
		signatureFor: settings.signatureFor,
	});
	if (!parsed.success) return null;
	const known = new Set(signaturesOf(stored).signatures.map((sig) => sig.id));
	const ids = new Set<string>();
	const signatures: Signature[] = [];
	for (const given of parsed.data.signatures) {
		if (given.id !== undefined && (!isSignatureId(given.id) || !known.has(given.id))) return null;
		let id = given.id ?? newSignatureId();
		while (given.id === undefined && (known.has(id) || ids.has(id))) id = newSignatureId();
		if (ids.has(id)) return null;
		ids.add(id);
		const signature = { id, name: given.name.trim(), html: given.html };
		if (!withinLimits(signature)) return null;
		signatures.push(signature);
	}
	const { new: forNew, answer } = parsed.data.signatureFor;
	for (const one of [forNew, answer]) {
		if (one !== null && !ids.has(one)) return null;
	}
	return { signatures, signatureFor: { new: forNew, answer } };
}

function withinLimits(signature: Signature): boolean {
	return (
		charactersOf(signature.name) <= SIGNATURE_LIMITS.name &&
		charactersOf(signature.html) <= SIGNATURE_LIMITS.html
	);
}
