// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { MailboxRole } from "@podbay/mail/app";
import { dateLanguage, m } from "~/i18n";
import type { Invitation, Me, Person } from "~/lib/session";

/** The words of the administration area that more than one of its screens says. */
export const INSTANCE_ROLE: Record<Person["role"], string> = {
	owner: m("Owner"),
	admin: m("Administrator"),
	member: m("Member"),
};
export const MAILBOX_ROLE: Record<MailboxRole, string> = {
	owner: m("Owner"),
	sender: m("Sender"),
	reader: m("Reader"),
};
export const INVITATION_STATE: Record<Invitation["state"], string> = {
	pending: m("Waiting"),
	accepted: m("Accepted"),
	revoked: m("Withdrawn"),
	expired: m("Expired"),
};

/** A day, as a person reads it. */
export const day = (instant: string) =>
	new Date(instant).toLocaleDateString(dateLanguage(), { dateStyle: "medium" });
/** A day and its time. */
export const moment = (instant: string) =>
	new Date(instant).toLocaleString(dateLanguage(), { dateStyle: "medium", timeStyle: "short" });

/** Whether the signed-in person may issue a recovery link for `person`. The Worker decides again. */
export function canRecover(me: Me, person: Person): boolean {
	if (person.id === me.user.id) return false;
	return me.role === "owner" || (me.role === "admin" && person.role === "member");
}
