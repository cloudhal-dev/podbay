// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The pure parts of keeping and showing an original (ADR-0015): the text its first bytes become,
 * and what is taken from the platform's `Authentication-Results` field. Nothing here touches a
 * binding. The key an original is stored under is made in `./storage-keys` (ADR-0029), written
 * whole into the row and read from the row; no code builds the key of an original from anything
 * (decision 2).
 */
import {
	AUTHENTICATION_METHODS,
	AUTHENTICATION_RESULTS,
	type Authentication,
	type AuthenticationMethod,
	type AuthenticationResult,
	type OriginalAnswer,
} from "../../shared/original";

// ── The platform's statement about SPF, DKIM and DMARC (decisions 18 and 19) ──

/** The identifier Email Routing writes into its own field (docs/cloudflare/ledger.json). */
export const PLATFORM_IDENTIFIER = "mx.cloudflare.net";
/** The stored field is cut to this many characters. */
export const AUTH_RESULTS_MAX = 2048;

/**
 * For each character of a header value, whether it stands outside every quoted string and
 * every comment (RFC 5322: `"…"` with `\` escapes, `(…)` nested). `unclosedFrom` is where a
 * quoted string or a comment begins that never closes: nothing from there on can be told apart.
 */
function scanPlain(value: string): { mask: boolean[]; unclosedFrom: number | null } {
	const mask: boolean[] = [];
	let quoted = false;
	let depth = 0;
	let opened = 0;
	for (let at = 0; at < value.length; at++) {
		const char = value[at];
		if ((quoted || depth > 0) && char === "\\") {
			mask.push(false, false);
			at += 1;
			continue;
		}
		if (quoted) {
			mask.push(false);
			if (char === '"') quoted = false;
		} else if (depth > 0) {
			mask.push(false);
			if (char === "(") depth += 1;
			else if (char === ")") depth -= 1;
		} else if (char === '"' || char === "(") {
			mask.push(false);
			opened = at;
			if (char === '"') quoted = true;
			else depth = 1;
		} else mask.push(true);
	}
	return { mask: mask.slice(0, value.length), unclosedFrom: quoted || depth > 0 ? opened : null };
}

/** The parts of a value between the separators that stand outside quoted strings and comments. */
function splitPlain(value: string, mask: readonly boolean[], separator: string): string[] {
	const parts: string[] = [];
	let from = 0;
	for (let at = 0; at < value.length; at++) {
		if (value[at] === separator && mask[at]) {
			parts.push(value.slice(from, at));
			from = at + 1;
		}
	}
	parts.push(value.slice(from));
	return parts;
}

/** A part of a field with its comments taken out and its edges trimmed. */
function withoutComments(part: string): string {
	let out = "";
	let quoted = false;
	let depth = 0;
	for (let at = 0; at < part.length; at++) {
		const char = part[at] ?? "";
		if ((quoted || depth > 0) && char === "\\") {
			if (quoted) out += char + (part[at + 1] ?? "");
			at += 1;
		} else if (quoted) {
			out += char;
			if (char === '"') quoted = false;
		} else if (depth > 0) {
			if (char === "(") depth += 1;
			else if (char === ")") depth -= 1;
			if (depth === 0) out += " ";
		} else if (char === "(") depth = 1;
		else {
			out += char;
			if (char === '"') quoted = true;
		}
	}
	return out.trim();
}

/**
 * The first `Authentication-Results` field of a message, when it is the platform's.
 *
 * The platform puts its own field in front of the message; any other field of that name may
 * be the sender's. Its page does not say how `headers` gives a field that occurs more than
 * once, so the value is cut at the first comma outside a quoted string or a comment, which
 * the field's grammar never has. When that cannot be told (a quoted string or a comment that
 * never closes), or the identifier is not exactly the platform's, nothing is kept.
 */
export function platformStatement(headers: Headers | undefined): string | null {
	return statementIn(headers?.get("authentication-results") ?? null);
}

function statementIn(value: string | null): string | null {
	if (value === null) return null;
	const whole = scanPlain(value);
	if (whole.unclosedFrom !== null) return null;
	const first = (splitPlain(value, whole.mask, ",")[0] ?? "").trim();
	// The identifier is what stands before the first semicolon, with an optional version.
	const identifier = withoutComments(splitPlain(first, scanPlain(first).mask, ";")[0] ?? "").split(
		/\s+/,
	);
	if (identifier[0] !== PLATFORM_IDENTIFIER) return null;
	if (identifier.length > 2 || (identifier.length === 2 && !/^\d+$/.test(identifier[1] ?? ""))) {
		return null;
	}
	return first.slice(0, AUTH_RESULTS_MAX);
}

const RESULT = /^(\S+?)\s*=\s*([a-z]+)(?=\s|$)/;
/** An SPF result about the envelope sender (RFC 8601 section 2.7.2), not the HELO name. */
const MAIL_FROM = /\ssmtp\.mailfrom\s*=/i;

/**
 * What a stored field says, for the answer of "Show original": the identifier and the first
 * result written for each of `spf`, `dkim` and `dmarc`, in the field's order, when the result is
 * one of RFC 8601's words. Only the first of each is taken: the platform writes its own results
 * before the comments that may hold what a sender wrote (the envelope sender, a domain), so a
 * later `dmarc=pass` that a sender managed to put inside such a comment never replaces the
 * platform's.
 *
 * SPF is the one exception. The platform writes two SPF results, the HELO name's first and the
 * envelope sender's after it (docs/cloudflare/ledger.json), and the envelope sender's is the
 * one that says whether the sending host may send for the sender's domain. So the first SPF
 * result with `smtp.mailfrom` takes the place of an earlier one without it. What could put a
 * false one in between is a `;` in the HELO name, which SMTP's grammar for it does not allow;
 * DKIM and DMARC are written before both and are not touched by it.
 *
 * `whole` says whether the field was read to its end. `null` when nothing was kept. Nothing is
 * judged here.
 */
export function authenticationOf(stored: string | null | undefined): Authentication | null {
	if (stored === null || stored === undefined || stored === "") return null;
	// A stored field that was cut inside a quoted string is read up to where that string begins.
	const cut = scanPlain(stored).unclosedFrom;
	const field = cut === null ? stored : stored.slice(0, cut);
	const parts = splitPlain(field, scanPlain(field).mask, ";");
	const identifier = withoutComments(parts[0] ?? "").split(/\s+/)[0] ?? "";
	if (identifier !== PLATFORM_IDENTIFIER) return null;
	const results: Authentication["results"] = [];
	let spfOfSender = false;
	for (const part of parts.slice(1)) {
		const plain = withoutComments(part);
		const found = RESULT.exec(plain);
		if (found === null) continue;
		const method = found[1] as AuthenticationMethod;
		const result = found[2] as AuthenticationResult;
		if (!AUTHENTICATION_METHODS.includes(method)) continue;
		if (!AUTHENTICATION_RESULTS.includes(result)) continue;
		const held = results.findIndex((one) => one.method === method);
		if (method === "spf" && !spfOfSender && MAIL_FROM.test(plain)) {
			spfOfSender = true;
			if (held !== -1) {
				results[held] = { method, result };
				continue;
			}
		}
		if (held !== -1) continue;
		results.push({ method, result });
	}
	// What was stored at the length Podbay keeps was cut there; so was a field read only up to a
	// quoted string that never closed.
	const whole = cut === null && stored.length < AUTH_RESULTS_MAX;
	return { identifier, results, whole };
}

/**
 * How a statement begins when it proves something: the identifier, which `statementIn` compared
 * with the platform's before anything gets here, then nothing but DKIM and ARC results, then
 * `dmarc=pass header.from=<domain>`. The SPF results, whose comments hold the envelope sender as
 * the sender wrote it, stand after that in every field seen (docs/cloudflare/ledger.json), and
 * nothing after it can change what this says. What comes before holds a signature's domain and
 * selector, the sender's words too: so no value and no comment there may hold a bracket, a quote
 * inside it, a backslash or a semicolon, by which a comment could be closed early or the
 * platform's own result be swallowed by one.
 */
const PROOF = new RegExp(
	[
		String.raw`^[^\s;]+(?:\s+\d+)?\s*;`,
		String.raw`(?:\s*(?:dkim|arc)=[a-z]+(?:\s+\([^()"\\;]*\))?(?:\s+[a-z.-]+=(?:[^\s()"\\;]+|"[^()"\\;]*"))*\s*;)*`,
		String.raw`\s*dmarc=pass\s+header\.from=([A-Za-z0-9.-]+)(?=[\s;]|$)`,
	].join(""),
);

/**
 * The domain one statement of the platform says passed DMARC, or `null`. This is asked before
 * something is decided by it (ADR-0035), so it is stricter than `authenticationOf`, which only
 * shows what is written: the field is read to its end, begins as `PROOF` says, has one DMARC
 * result and no other, and names one domain in it. Where the platform's words and a sender's
 * cannot be told apart, nothing is proven.
 */
function provenDomainIn(statement: string | null): string | null {
	const proof = statement === null ? null : PROOF.exec(statement);
	if (statement === null || proof === null) return null;
	// Podbay cut the field here, so the domain may be the start of a longer one.
	if (proof[0].length >= AUTH_RESULTS_MAX) return null;
	const { mask, unclosedFrom } = scanPlain(statement);
	if (unclosedFrom !== null) return null;
	const found = splitPlain(statement, mask, ";")
		.map(withoutComments)
		.filter((part) => /^dmarc\s*=/i.test(part));
	if (found.length !== 1 || found[0]?.split(/\sheader\.from\s*=/i).length !== 2) return null;
	return proof[1]?.toLowerCase() ?? null;
}

/**
 * The domain the platform proved for a message by DMARC, or `null` when it proved none
 * (ADR-0035, decision 2). Two readings of the platform's field must say the same:
 *
 * - `kept`, the statement taken from `message.headers` when the message arrived (ADR-0015,
 *   decision 18);
 * - the first `Authentication-Results` field of the message itself, from `rawHeaders`: the list
 *   of header fields the parser found, in their order, as the row keeps it. The platform's page
 *   asks for this one before anything is decided, because `headers` joins fields of one name
 *   into one text (docs/cloudflare/ledger.json, `runtime.email.authentication_results`). A
 *   later field is never looked at.
 */
export function provenDomainOf(kept: unknown, rawHeaders: unknown): string | null {
	if (typeof kept !== "string" || typeof rawHeaders !== "string") return null;
	let fields: unknown;
	try {
		fields = JSON.parse(rawHeaders);
	} catch {
		return null;
	}
	if (!Array.isArray(fields)) return null;
	const first = (fields as ({ key?: unknown; value?: unknown } | null)[]).find(
		(field) => field?.key === "authentication-results",
	);
	if (typeof first?.value !== "string") return null;
	const proven = provenDomainIn(statementIn(kept));
	return proven !== null && proven === provenDomainIn(statementIn(first.value)) ? proven : null;
}

// ── The first bytes of an original as text (decision 14) ──

/**
 * Where the last whole UTF-8 character of a cut ends: a sequence that the cut went through is
 * left out, so a character is never shown as broken only because the answer stops there.
 */
function wholeCharacters(bytes: Uint8Array): number {
	for (let back = 1; back <= 3 && back <= bytes.length; back++) {
		const byte = bytes[bytes.length - back] ?? 0;
		if (byte < 0x80) return bytes.length;
		if (byte >= 0xc0) {
			const needs = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : 2;
			return needs > back ? bytes.length - back : bytes.length;
		}
	}
	return bytes.length;
}

/** The lines up to the first empty one, and what follows it. */
export function splitOriginal(text: string): { header: string; rest: string } {
	const lead = /^\r?\n/.exec(text);
	if (lead !== null) return { header: "", rest: text.slice(lead[0].length) };
	const gap = /\r?\n\r?\n/.exec(text);
	if (gap === null) return { header: text, rest: "" };
	return { header: text.slice(0, gap.index), rest: text.slice(gap.index + gap[0].length) };
}

/**
 * The answer of "Show original" from the first bytes of the object. The bytes become text as
 * JMAP's raw form does: UTF-8, U+FFFD for what is not, NUL dropped. `authentication` is in
 * the answer only when `withAuthentication` says so (`AUTHENTICATION_SHOWN`).
 */
export function originalAnswer(
	bytes: Uint8Array,
	size: number,
	authResults: string | null | undefined,
	withAuthentication: boolean,
): OriginalAnswer {
	const shown = bytes.length < size ? wholeCharacters(bytes) : bytes.length;
	const text = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true })
		.decode(bytes.subarray(0, shown))
		.replaceAll("\u0000", "");
	return {
		size,
		shown,
		...splitOriginal(text),
		...(withAuthentication ? { authentication: authenticationOf(authResults) } : {}),
	};
}
