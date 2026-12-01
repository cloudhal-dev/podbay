// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A message that began before what it starts with was read: the person's text style, from their
 * choices (ADR-0043), and the mailbox's signature, from its settings (ADR-0022). The compose
 * form remembers what is still to come, and puts it in when it arrives, as if it had been there
 * from the start, while nothing was written in the message.
 */
import type { TextStyleNames } from "../../shared/index";
import { t } from "../i18n/index";
import { sameWords, withSignature } from "./signatures";
import { restyled } from "./text-style-block";

/**
 * What a message still waits for when it begins: the person's text style while their choices
 * are not read from their account yet, and which signature it starts with (`kind`) while the
 * mailbox's settings are not read. A draft waits for neither: it keeps its own style and its own
 * signature (decision 9 of each record).
 */
export function stillToCome(
	begins: { readonly draft: boolean; readonly kind: "new" | "answer" },
	read: { readonly choices: boolean; readonly settings: boolean },
): { style: boolean; signature: "new" | "answer" | null } {
	if (begins.draft) return { style: false, signature: null };
	return { style: !read.choices, signature: read.settings ? null : begins.kind };
}

/** What arrived after a message began: the person's text style, and the signature's HTML. */
export interface ArrivedLate {
	readonly style?: TextStyleNames;
	readonly signature?: string;
}

/**
 * The body once what it waited for arrived, as if it had been there from the start: in the
 * person's text style, then with its signature inside that style's block. Only while nothing was
 * written: a body whose words differ from `began`, what the message began with, stays as it is.
 * `latest(began, began, arrived)` is what the message is then taken to have begun with, so what
 * arrives later still is compared with it.
 */
export function latest(written: string, began: string, arrived: ArrivedLate): string {
	if (!sameWords(written, began)) return written;
	let body = written;
	if (arrived.style !== undefined) body = restyled(body, arrived.style);
	if (arrived.signature !== undefined) {
		body = withSignature(body, arrived.signature, t("Forwarded message:"));
	}
	return body;
}
