// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The only module that writes logs (rule S7). A log line is one JSON object with a level, an
 * event name and a few fields. It never carries mail: no body, no subject, no address. Callers
 * pass opaque ids; anything that looks like an address in a string field is masked here as well,
 * because error messages from libraries can quote one.
 */

export type LogValue = string | number | boolean | null | undefined;
export type LogFields = Record<string, LogValue>;
export type LogLevel = "info" | "warn" | "error";

const MAX_STRING = 500;
/** The longest pieces of a text made only of the characters an address is made of. */
const PIECES = /[A-Za-z0-9._%+@-]+/g;
/** What stands after an `@` when it is a domain: a name, a dot and more. */
const DOMAIN = /^[A-Za-z0-9-]+\.[A-Za-z0-9-]/;

/**
 * A piece that holds an address is masked whole. Each character is read a fixed number of times,
 * however long the text is: a library's error can quote a text a stranger wrote.
 */
function maskPiece(piece: string): string {
	const parts = piece.split("@");
	const holds = parts.some((part, at) => at > 0 && parts[at - 1] !== "" && DOMAIN.test(part));
	return holds ? "<address>" : piece;
}

/** A string with addresses masked and its length capped. */
export function redact(value: string): string {
	const masked = value.replace(PIECES, maskPiece);
	return masked.length > MAX_STRING ? `${masked.slice(0, MAX_STRING)}…` : masked;
}

/** The line that is written: stable key order, strings redacted, undefined fields dropped. */
export function logLine(level: LogLevel, event: string, fields: LogFields = {}): string {
	const line: Record<string, LogValue> = { level, event };
	for (const [key, value] of Object.entries(fields)) {
		if (value === undefined || key === "level" || key === "event") continue;
		line[key] = typeof value === "string" ? redact(value) : value;
	}
	return JSON.stringify(line);
}

/** What is safe to log about a caught value: its name and its (redacted) message. */
export function errorFields(error: unknown): LogFields {
	if (error instanceof Error) return { error: error.name, message: error.message };
	return { error: "non-error", message: String(error) };
}

export const log = {
	info(event: string, fields?: LogFields): void {
		// biome-ignore lint/suspicious/noConsole: the log module is where logs are written
		console.log(logLine("info", event, fields));
	},
	warn(event: string, fields?: LogFields): void {
		// biome-ignore lint/suspicious/noConsole: the log module is where logs are written
		console.warn(logLine("warn", event, fields));
	},
	error(event: string, fields?: LogFields): void {
		// biome-ignore lint/suspicious/noConsole: the log module is where logs are written
		console.error(logLine("error", event, fields));
	},
};

/**
 * Lines written somewhere else than where they are said, for code that must not write one itself:
 * the platform adds the fields of the event to a line, and the event of a message that arrives
 * names its sender and its recipient. Each resolves once its line is written, and never rejects.
 */
export type Lines = {
	readonly [level in LogLevel]: (event: string, fields?: LogFields) => Promise<void>;
};
