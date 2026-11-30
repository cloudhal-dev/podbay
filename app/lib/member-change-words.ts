// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { MailboxRole, MemberChange } from "@podbay/mail/app";
import { m, t } from "~/i18n";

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
	// An address given or taken by someone who manages the instance (ADR-0036, decision 7).
	if (change.change === "address_added" || change.change === "address_removed") {
		const address = change.address || t("an address");
		if (change.change === "address_removed") {
			return t("{by} took the address {address} from this mailbox", { by, address });
		}
		return change.wasAnothers
			? t("{by} gave this mailbox the address {address}, which was another mailbox's", {
					by,
					address,
				})
			: t("{by} gave this mailbox the address {address}", { by, address });
	}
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
