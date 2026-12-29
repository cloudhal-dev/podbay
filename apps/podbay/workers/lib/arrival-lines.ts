// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The log lines about a message that arrives (rule S7, #282).
 *
 * The platform adds the fields of the event to every line a handler writes, and the event of the
 * `email` handler names the sender and the recipient. So that handler writes no line itself: it
 * hands each to this entrypoint of the same Worker, by the loopback binding the platform makes
 * for it (`ctx.exports`). The call is an event of its own, which holds the name of the method
 * and nothing of the message.
 *
 * The entrypoint has one method and no `fetch`; nothing in `wrangler.jsonc` binds it. It writes
 * through the one log module, so what is in the fields is masked there as everywhere.
 */
import { WorkerEntrypoint } from "cloudflare:workers";
import { type Lines, type LogFields, type LogLevel, log } from "@podbay/platform/log";
import type { Env } from "../types";

export class ArrivalLines extends WorkerEntrypoint<Env> {
	write(level: LogLevel, event: string, fields: LogFields): void {
		log[level](event, fields);
	}
}

/** The part of the handler's context this needs. */
export interface Loopback {
	readonly exports: {
		readonly ArrivalLines: {
			write(level: LogLevel, event: string, fields: LogFields): Promise<void>;
		};
	};
}

/**
 * The lines of the `email` handler, written by the entrypoint. Each waits until its line is
 * written, so a failure thrown right after it does not lose it. None throws: a line that could
 * not be handed over is lost, because written here it would carry both addresses.
 */
export function arrivalLines(ctx: Loopback): Lines {
	const write =
		(level: LogLevel) =>
		async (event: string, fields: LogFields = {}): Promise<void> => {
			try {
				await ctx.exports.ArrivalLines.write(level, event, fields);
			} catch {
				// Lost on purpose: see above.
			}
		};
	return { info: write("info"), warn: write("warn"), error: write("error") };
}
