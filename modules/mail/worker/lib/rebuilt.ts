// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A message without an original, as a standard `.eml` file made from its row (ADR-0032,
 * decision 3): a message sent from here, a draft, one waiting in Scheduled, or one received
 * before originals were kept (ADR-0015). One pure function makes it, the same every time for the
 * same row, so an export taken up again after a failure writes the same bytes.
 *
 * What it holds: From, To, Cc, Bcc (only for mail this mailbox wrote), Subject, Date, Message-ID,
 * In-Reply-To and References, the body as text and as HTML, and the files, read from the bucket a
 * chunk at a time by the caller. Nothing is added to mark it as rebuilt; the manifest says so.
 *
 * Every value comes from a row that a stranger may have filled, so none reaches a header as it
 * is: a line break or a control character never survives, a word outside ASCII is an encoded word
 * (RFC 2047), an address that is not plainly one is left out, and a file's name and type are
 * held to safe forms. The body and every file are base64, so no line of them can be a boundary.
 */
import { plainTextOf } from "../../shared/html-text";
import { nameOf, storedNames } from "../../shared/recipient-names";
import { headerFilename } from "./filenames";
import { fromOf } from "./outgoing-message";
import { base64Lines } from "./zip";

/** A piece of an entry that is written after its head. */
export type Segment =
	/** A few bytes of Podbay's own text: a part's header, a boundary. */
	| { kind: "text"; text: string }
	/** An object of the bucket, read a chunk at a time: an original as it is, a file as base64. */
	| { kind: "object"; key: string; size: number; base64: boolean };

/** An entry: the bytes it begins with, then the rest, in order. */
export interface EntryPlan {
	head: Uint8Array;
	rest: Segment[];
}

/** The row of a message, as far as rebuilding it reads it. */
export interface MessageRow {
	id: string;
	subject: string | null;
	sender: string | null;
	recipient: string | null;
	cc: string | null;
	bcc: string | null;
	recipient_names?: string | null;
	date: string | null;
	message_id: string | null;
	in_reply_to: string | null;
	email_references: string | null;
	body: string | null;
	raw_headers: string | null;
}

/** A file of the message, as its row has it, with the key its bytes are under. */
export interface FileOf {
	filename: string;
	mimetype: string;
	content_id: string | null;
	disposition: string | null;
	size: number;
	key: string;
}

const MIXED = "=_podbay_mixed";
const ALTERNATIVE = "=_podbay_alternative";
const CRLF = "\r\n";
const encoder = new TextEncoder();

/** A value with every line break and control character made a space. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are what is removed.
const clean = (value: string): string => value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();

const PRINTABLE = /^[\x20-\x7e]*$/;

/** Text for a header: as it is when it is plain ASCII, else encoded words (RFC 2047), folded. */
export function headerText(value: string): string {
	const text = clean(value);
	if (PRINTABLE.test(text) && text.length <= 900 && !text.includes("=?")) return text;
	return encodedWords(text);
}

/** Text as encoded words (RFC 2047), at most 45 bytes of it each, folded. */
function encodedWords(text: string): string {
	const words: string[] = [];
	let chunk = "";
	for (const character of text) {
		if (encoder.encode(chunk + character).length > 45) {
			words.push(chunk);
			chunk = "";
		}
		chunk += character;
	}
	if (chunk !== "") words.push(chunk);
	return words.map((word) => `=?UTF-8?B?${base64Text(word)}?=`).join(`${CRLF} `);
}

function base64Text(text: string): string {
	const lines = new TextDecoder().decode(base64Lines(encoder.encode(text)));
	return lines.replaceAll(CRLF, "");
}

/** An address as it may stand in a header: printable, without the characters that separate. */
const SAFE_ADDRESS = /^[^\s<>",;:\\()[\]@]+@[^\s<>",;:\\()[\]@]+$/;

function mailbox(address: string, name: string | undefined): string | null {
	const plain = address.trim();
	if (!SAFE_ADDRESS.test(plain) || !PRINTABLE.test(plain)) return null;
	if (name === undefined || clean(name) === "") return plain;
	const shown = clean(name);
	// A plain name is quoted; one with a quote, a backslash or text outside ASCII is encoded
	// words, which every reader takes and no character of it can end.
	const display =
		PRINTABLE.test(shown) && !/["\\]/.test(shown) && !shown.includes("=?")
			? `"${shown}"`
			: encodedWords(shown);
	return `${display} <${plain}>`;
}

const addressesOf = (field: string | null): string[] =>
	(field ?? "")
		.split(",")
		.map((one) => one.trim())
		.filter((one) => one !== "");

/** RFC 5322's date: `Mon, 30 Nov 2026 10:00:00 +0000`, or `null` for a time Podbay did not write. */
export function mailDate(iso: string | null): string | null {
	const time = iso !== null && /^\d{4}-\d{2}-\d{2}T/.test(iso) ? Date.parse(iso) : Number.NaN;
	if (Number.isNaN(time)) return null;
	const at = new Date(time);
	const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
	const months = [
		"Jan",
		"Feb",
		"Mar",
		"Apr",
		"May",
		"Jun",
		"Jul",
		"Aug",
		"Sep",
		"Oct",
		"Nov",
		"Dec",
	];
	const two = (n: number) => String(n).padStart(2, "0");
	return `${days[at.getUTCDay()]}, ${two(at.getUTCDate())} ${months[at.getUTCMonth()]} ${at.getUTCFullYear()} ${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())} +0000`;
}

/** A message id as it may stand between angle brackets, or `null`. */
function messageId(value: string | null): string | null {
	if (value === null) return null;
	const id = value.trim().replace(/^<|>$/g, "");
	return /^[\x21-\x7e]+$/.test(id) && !/[<>]/.test(id) && id.length <= 900 ? `<${id}>` : null;
}

function referencesOf(stored: string | null): string[] {
	if (stored === null) return [];
	try {
		const list: unknown = JSON.parse(stored);
		return Array.isArray(list) ? list.filter((one): one is string => typeof one === "string") : [];
	} catch {
		return [];
	}
}

/** A type a file may be declared as: `type/subtype` of plain characters, or opaque bytes. */
function fileType(mimetype: string): string {
	const type = mimetype.trim().toLowerCase();
	return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(type)
		? type
		: "application/octet-stream";
}

/** A file's name in its part: a plain fallback and the name itself, encoded (RFC 2231). */
function fileName(name: string): string {
	const plain = headerFilename(clean(name))
		.replace(/[^\x20-\x7e]/g, "_")
		.replaceAll('"', "_");
	const encoded = encodeURIComponent(clean(name)).replace(
		/['()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
	);
	return `filename="${plain}";${CRLF} filename*=UTF-8''${encoded}`;
}

function header(name: string, value: string | null): string {
	return value === null || value === "" ? "" : `${name}: ${value}${CRLF}`;
}

function addressHeader(name: string, list: (string | null)[]): string {
	const kept = list.filter((one): one is string => one !== null);
	return kept.length === 0 ? "" : `${name}: ${kept.join(`,${CRLF} `)}${CRLF}`;
}

/**
 * The plan of a rebuilt message: its head (the header, the body as text and as HTML, and the
 * header of its first file), then each file as base64 read from the bucket, then the end.
 * `ours` is whether this mailbox wrote it: only then is Bcc written.
 */
export function rebuild(row: MessageRow, files: readonly FileOf[], ours: boolean): EntryPlan {
	const names = storedNames(row.recipient_names, [row.recipient, row.cc, row.bcc]);
	const named = (field: string | null) =>
		addressesOf(field).map((address) => mailbox(address, nameOf(names, address)));
	const from = fromOf({ sender: row.sender, raw_headers: row.raw_headers });
	const fromLine =
		typeof from === "string" ? mailbox(from, undefined) : mailbox(from.email, from.name);
	const references = referencesOf(row.email_references)
		.map(messageId)
		.filter((one): one is string => one !== null);
	const html = row.body ?? "";

	let head =
		addressHeader("From", [fromLine]) +
		addressHeader("To", named(row.recipient)) +
		addressHeader("Cc", named(row.cc)) +
		(ours ? addressHeader("Bcc", named(row.bcc)) : "") +
		header("Subject", headerText(row.subject ?? "")) +
		header("Date", mailDate(row.date)) +
		header("Message-ID", messageId(row.message_id)) +
		header("In-Reply-To", messageId(row.in_reply_to)) +
		header("References", references.length > 0 ? references.join(`${CRLF} `) : null) +
		`MIME-Version: 1.0${CRLF}`;
	if (files.length > 0) {
		head += `Content-Type: multipart/mixed; boundary="${MIXED}"${CRLF}${CRLF}--${MIXED}${CRLF}`;
	}
	const textPart = (type: string) =>
		`--${ALTERNATIVE}${CRLF}Content-Type: ${type}; charset=utf-8${CRLF}Content-Transfer-Encoding: base64${CRLF}${CRLF}`;
	const parts: Uint8Array[] = [
		encoder.encode(
			`${head}Content-Type: multipart/alternative; boundary="${ALTERNATIVE}"${CRLF}${CRLF}${textPart("text/plain")}`,
		),
		base64Lines(encoder.encode(plainTextOf(html))),
		encoder.encode(textPart("text/html")),
		base64Lines(encoder.encode(html)),
		encoder.encode(`--${ALTERNATIVE}--${CRLF}`),
	];
	const length = parts.reduce((sum, part) => sum + part.length, 0);
	const bytes = new Uint8Array(length);
	let at = 0;
	for (const part of parts) {
		bytes.set(part, at);
		at += part.length;
	}

	const rest: Segment[] = [];
	for (const file of files) {
		const id = messageId(file.content_id);
		const disposition = file.disposition === "inline" ? "inline" : "attachment";
		rest.push({
			kind: "text",
			text:
				`${CRLF}--${MIXED}${CRLF}Content-Type: ${fileType(file.mimetype)}${CRLF}` +
				`Content-Disposition: ${disposition}; ${fileName(file.filename)}${CRLF}` +
				header("Content-ID", id) +
				`Content-Transfer-Encoding: base64${CRLF}${CRLF}`,
		});
		rest.push({ kind: "object", key: file.key, size: file.size, base64: true });
	}
	if (files.length > 0) rest.push({ kind: "text", text: `${CRLF}--${MIXED}--${CRLF}` });
	return { head: bytes, rest };
}

/** The plan of a message that has its original: the original's bytes, exactly. */
export function original(key: string, size: number): EntryPlan {
	return { head: new Uint8Array(0), rest: [{ kind: "object", key, size, base64: false }] };
}
