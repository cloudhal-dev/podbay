// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { STORAGE_LIMITS } from "@podbay/contract/storage-limit";
import type { AuditKind, AuditPerson, AuditRow } from "shared/audit";
import { m, plural, t } from "~/i18n";

/**
 * The words of the audit log (#11): a name for each kind, for the filter, and one sentence for
 * each row. Each sentence is a whole message, so a language orders it its own way; what goes
 * into it is an address the instance holds or a number, never a word of mail.
 */
export const KIND_LABEL: Record<AuditKind, string> = {
	"setup.owner_created": m("Instance set up"),
	"mailbox.created": m("Mailbox created"),
	"mailbox.settings_updated": m("Mailbox settings changed"),
	"mailbox.deleted": m("Mailbox deleted"),
	"invitation.created": m("Invitation made"),
	"invitation.revoked": m("Invitation withdrawn"),
	"invitation.accepted": m("Invitation accepted"),
	"membership.set": m("Member added or changed"),
	"membership.removed": m("Member removed"),
	"key.created": m("Key made"),
	"key.revoked": m("Key revoked"),
	"recovery.issued": m("Recovery link made"),
	"recovery.used": m("Recovery link used"),
	"recovery_address.set": m("Recovery address given"),
	"recovery_address.proven": m("Recovery address proved"),
	"recovery_address.removed": m("Recovery address removed"),
	"reset.sent": m("Link to choose a password mailed"),
	"reset.used": m("New password chosen by a mailed link"),
	"person.renamed": m("Name changed"),
	"instance.storage_limit_changed": m("Size of a mailbox changed"),
	"mailbox.known_addresses_forgotten": m("Known addresses forgotten"),
	"mailbox.rules_changed": m("Filters changed"),
	"mailbox.sender_blocked": m("Sender blocked"),
	"mailbox.sender_unblocked": m("Sender unblocked"),
	"mailbox.auto_reply_changed": m("Automatic reply changed"),
	"mailbox.image_sender_added": m("Images always shown for a sender"),
	"mailbox.image_sender_removed": m("Images no longer always shown for a sender"),
	"mailbox.trusted_sender_added": m("Sender trusted"),
	"mailbox.trusted_sender_removed": m("Sender no longer trusted"),
	"mailbox.phishing_reported": m("Message reported as phishing"),
	"mailbox.phishing_cleared": m("Phishing mark taken off"),
	"mailbox.bulk": m("Many conversations changed"),
	"mailbox.bulk_undone": m("Change to many conversations taken back"),
	"mailbox.address_added": m("Address given to a mailbox"),
	"mailbox.address_removed": m("Address taken from a mailbox"),
	"mailbox.export_started": m("Export started"),
	"mailbox.export_finished": m("Export ready"),
	"mailbox.export_failed": m("Export failed"),
	"mailbox.export_downloaded": m("Export downloaded"),
	"mailbox.export_deleted": m("Export deleted"),
	"mailbox.export_expired": m("Export expired"),
};

const MADE_MEMBER = {
	owner: m("{by} made {person} an owner of {mailbox}"),
	sender: m("{by} made {person} a sender of {mailbox}"),
	reader: m("{by} made {person} a reader of {mailbox}"),
	member: m("{by} made {person} a member of {mailbox}"),
} as const;
const MADE_THEMSELVES = {
	owner: m("{by} made themselves an owner of {mailbox}"),
	sender: m("{by} made themselves a sender of {mailbox}"),
	reader: m("{by} made themselves a reader of {mailbox}"),
	member: m("{by} made themselves a member of {mailbox}"),
} as const;

/** A person as a row names them: their address, or that the account is gone. */
function who(person: AuditPerson | null | undefined, start: boolean): string {
	if (person?.email) return person.email;
	return start ? t("A person whose account is gone") : t("a person whose account is gone");
}

/** The one sentence of a row. */
export function auditSentence(row: AuditRow): string {
	const by = row.actor === null ? t("The operator") : who(row.actor, true);
	const target = row.target;
	const mailbox = target?.kind === "mailbox" ? target.address : t("a mailbox");
	const person = target?.kind === "person" ? who(target.person, false) : who(null, false);
	const email =
		target?.kind === "invitation" && target.email !== null ? target.email : t("a person");
	const detail = row.detail;
	// A row about the person themselves, at the start of the sentence.
	const own = who(target?.kind === "person" ? target.person : row.actor, true);
	switch (row.action) {
		case "setup.owner_created":
			return t("{by} set up this instance and became its first owner", { by });
		case "mailbox.created":
			return detail.forAnother
				? t("{by} created {mailbox} for another person", { by, mailbox })
				: t("{by} created {mailbox}", { by, mailbox });
		case "mailbox.settings_updated":
			return t("{by} changed the settings of {mailbox}", { by, mailbox });
		case "mailbox.deleted":
			return detail.removed === undefined
				? t("{by} deleted {mailbox}", { by, mailbox })
				: plural(
						detail.removed.objects,
						"{by} deleted {mailbox}: {rows} rows and {count} stored file went with it",
						"{by} deleted {mailbox}: {rows} rows and {count} stored files went with it",
						{ by, mailbox, rows: detail.removed.rows },
					);
		case "invitation.created":
			return detail.role === "admin"
				? t("{by} invited {email} as an administrator", { by, email })
				: t("{by} invited {email} as a member", { by, email });
		case "invitation.revoked":
			return t("{by} withdrew the invitation of {email}", { by, email });
		case "invitation.accepted":
			return t("{by} accepted the invitation of {email} and joined the instance", { by, email });
		case "membership.set": {
			const role =
				detail.role === "owner" || detail.role === "sender" || detail.role === "reader"
					? detail.role
					: "member";
			return detail.self
				? t(MADE_THEMSELVES[role], { by, mailbox })
				: t(MADE_MEMBER[role], { by, person: who(detail.person, false), mailbox });
		}
		case "membership.removed":
			return detail.self
				? t("{by} left {mailbox}", { by, mailbox })
				: t("{by} removed {person} from {mailbox}", {
						by,
						person: who(detail.person, false),
						mailbox,
					});
		case "key.created":
			return detail.access === "write"
				? t("{by} made a key for programs that reads and writes drafts", { by })
				: t("{by} made a key for programs that reads", { by });
		case "key.revoked":
			return t("{by} revoked a key for programs", { by });
		case "recovery.issued":
			return t("{by} made a recovery link for {person}", { by, person });
		case "recovery.used":
			return t("{person} used a recovery link and chose a new password", {
				person: who(target?.kind === "person" ? target.person : row.actor, true),
			});
		case "recovery_address.set":
			return t("{person} gave a recovery address", { person: own });
		case "recovery_address.proven":
			return t("{person} proved their recovery address", { person: own });
		case "recovery_address.removed":
			return t("{person} removed their recovery address", { person: own });
		case "reset.sent":
			return t("A link to choose a new password was mailed to the recovery address of {person}", {
				person,
			});
		case "reset.used":
			return t("{person} chose a new password with a link mailed to their recovery address", {
				person: own,
			});
		case "person.renamed":
			return t("{person} changed their name", { person: own });
		case "instance.storage_limit_changed":
			return detail.storageLimit === STORAGE_LIMITS.paid
				? t("{by} set the size of a mailbox to the Workers Paid plan's, 10 GB", { by })
				: t("{by} set the size of a mailbox to the Workers Free plan's, 1 GB", { by });
		case "mailbox.known_addresses_forgotten":
			return t("{by} made {mailbox} forget the addresses it has written to", { by, mailbox });
		case "mailbox.rules_changed":
			return t("{by} changed the filters of {mailbox}", { by, mailbox });
		case "mailbox.sender_blocked":
			return detail.sender === "domain"
				? t("{by} blocked a domain in {mailbox}", { by, mailbox })
				: t("{by} blocked a sender in {mailbox}", { by, mailbox });
		case "mailbox.sender_unblocked":
			return detail.sender === "domain"
				? t("{by} unblocked a domain in {mailbox}", { by, mailbox })
				: t("{by} unblocked a sender in {mailbox}", { by, mailbox });
		case "mailbox.auto_reply_changed":
			return detail.enabled
				? t("{by} turned on the automatic reply of {mailbox}", { by, mailbox })
				: t("{by} turned off the automatic reply of {mailbox}", { by, mailbox });
		case "mailbox.image_sender_added":
			return t("{by} chose to always show images from a sender in {mailbox}", { by, mailbox });
		case "mailbox.image_sender_removed":
			return t("{by} stopped always showing images from a sender in {mailbox}", {
				by,
				mailbox,
			});
		case "mailbox.trusted_sender_added":
			return t("{by} made a sender trusted in {mailbox}", { by, mailbox });
		case "mailbox.trusted_sender_removed":
			return t("{by} took a sender off the trusted senders of {mailbox}", { by, mailbox });
		case "mailbox.phishing_reported":
			return t("{by} reported a message in {mailbox} as phishing", { by, mailbox });
		case "mailbox.phishing_cleared":
			return t("{by} took the phishing mark off a message in {mailbox}", { by, mailbox });
		case "mailbox.bulk": {
			const count = detail.conversations ?? 0;
			return plural(
				count,
				"{by} changed {count} conversation in {mailbox} at once",
				"{by} changed {count} conversations in {mailbox} at once",
				{ by, mailbox },
			);
		}
		case "mailbox.bulk_undone": {
			const count = detail.conversations ?? 0;
			return plural(
				count,
				"{by} took back a change to {count} conversation in {mailbox}",
				"{by} took back a change to {count} conversations in {mailbox}",
				{ by, mailbox },
			);
		}
		case "mailbox.address_added": {
			const address = detail.address ?? t("an address");
			return detail.wasAnothers
				? t("{by} gave {mailbox} the address {address}, which was another mailbox's", {
						by,
						mailbox,
						address,
					})
				: t("{by} gave {mailbox} the address {address}", { by, mailbox, address });
		}
		case "mailbox.address_removed":
			return t("{by} took the address {address} from {mailbox}", {
				by,
				mailbox,
				address: detail.address ?? t("an address"),
			});
		case "mailbox.export_started":
			return plural(
				detail.messages ?? 0,
				"{by} started an export of {mailbox} with {count} message",
				"{by} started an export of {mailbox} with {count} messages",
				{ by, mailbox },
			);
		case "mailbox.export_finished":
			return plural(
				detail.messages ?? 0,
				"An export of {mailbox} for {by} is ready, with {count} message",
				"An export of {mailbox} for {by} is ready, with {count} messages",
				{ by, mailbox },
			);
		case "mailbox.export_failed":
			return t("An export of {mailbox} for {by} failed", { by, mailbox });
		case "mailbox.export_downloaded":
			return t("{by} downloaded an export of {mailbox}", { by, mailbox });
		case "mailbox.export_deleted":
			return t("An export of {mailbox} for {by} was deleted", { by, mailbox });
		case "mailbox.export_expired":
			return t("An export of {mailbox} for {by} expired and was deleted", { by, mailbox });
	}
}
