// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { m, t } from "~/i18n";
import type { MailboxRole, MemberChange } from "~/types";

const MADE: Record<MailboxRole | "member", string> = {
	owner: m("{by} made {person} an owner"),
	sender: m("{by} made {person} a sender"),
	reader: m("{by} made {person} a reader"),
	member: m("{by} made {person} a member"),
};
const MADE_THEMSELVES: Record<MailboxRole | "member", string> = {
	owner: m("{by} made themselves an owner"),
	sender: m("{by} made themselves a sender"),
	reader: m("{by} made themselves a reader"),
	member: m("{by} made themselves a member"),
};

/**
 * One change to the members of a mailbox in words: who changed whose membership. The record on
 * the members page and the owners' notice of changes made by someone who was not an owner say it
 * the same way.
 */
export function changeText(change: MemberChange): string {
	const by = change.by ?? t("A person whose account is gone");
	const person = change.person ?? t("a person whose account is gone");
	if (change.change === "removed") {
		return change.self
			? t("{by} left the mailbox", { by })
			: t("{by} removed {person}", { by, person });
	}
	// Each is a whole sentence, so a language can order it its own way.
	const made = change.self ? MADE_THEMSELVES : MADE;
	return t(made[change.role ?? "member"], { by, person });
}
