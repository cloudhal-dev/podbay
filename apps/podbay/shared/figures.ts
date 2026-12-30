// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The instance's figures (ADR-0019, decision 1), as `GET /api/v1/instance/figures` answers them,
 * for the Worker and the app alike. They come from the accounts database only, which holds no
 * mail: how many people, mailboxes and invitations waiting, and the instance's activity, the
 * audit log's entries about the instance counted by kind and day.
 *
 * Every kind of entry is on exactly one of the two lists below. A kind about what members do
 * inside a mailbox is never counted, alone or in a total: with few mailboxes, a total of it would
 * tell someone who is not a member of a mailbox what was done in it. A kind added to the log is
 * on neither list until it is placed, and `test/unit/figures.test.ts` fails until it is.
 */
import type { Day } from "@podbay/contract/days";
import type { AuditKind } from "./audit";

/** The kinds of entry the instance's activity counts: about the instance, never inside a mailbox. */
export const COUNTED_KINDS = [
	"setup.owner_created",
	"invitation.created",
	"invitation.accepted",
	"invitation.revoked",
	"membership.set",
	"membership.removed",
	"key.created",
	"key.revoked",
	"recovery.issued",
	"recovery.used",
	"mailbox.created",
	"mailbox.deleted",
] as const satisfies readonly AuditKind[];
export type CountedKind = (typeof COUNTED_KINDS)[number];

/**
 * The kinds that are never counted, now or later: what a mailbox's owners and members do inside
 * it. The two about images were added to the log after ADR-0019 and are placed here by its rule
 * (option A1: no kind about what members do inside a mailbox). The five of a recovery address and
 * a link mailed there (ADR-0042) were added after it too, and are not counted: ADR-0019 decided
 * the twelve that are; nor is a person's change of their own name, for the same reason. The last,
 * the instance's limit of a mailbox's size (ADR-0027), is about the instance, and is placed here
 * for the same reason: counting it is the lead's to decide.
 */
export const NOT_COUNTED_KINDS = [
	"recovery_address.set",
	"recovery_address.proven",
	"recovery_address.removed",
	"reset.sent",
	"reset.used",
	"person.renamed",
	"mailbox.settings_updated",
	"mailbox.bulk",
	"mailbox.bulk_undone",
	"mailbox.rules_changed",
	"mailbox.sender_blocked",
	"mailbox.sender_unblocked",
	"mailbox.auto_reply_changed",
	"mailbox.known_addresses_forgotten",
	"mailbox.image_sender_added",
	"mailbox.image_sender_removed",
	// ADR-0035: trusting a sender is done inside a mailbox, as blocking one is.
	"mailbox.trusted_sender_added",
	"mailbox.trusted_sender_removed",
	// ADR-0034: reporting a message as phishing, and taking the mark off, are done inside a
	// mailbox, so by the same rule they are never counted.
	"mailbox.phishing_reported",
	"mailbox.phishing_cleared",
	// ADR-0036: an address given to a mailbox or taken from it. It was added after ADR-0019, which
	// decided the twelve that are counted, so it is not.
	"mailbox.address_added",
	"mailbox.address_removed",
	// Placed here while building ADR-0027, for the lead: the twelve counted kinds are ADR-0019's.
	"instance.storage_limit_changed",
	// An export of one mailbox (ADR-0032): inside a mailbox, so never counted for the instance.
	"mailbox.export_started",
	"mailbox.export_finished",
	"mailbox.export_failed",
	"mailbox.export_downloaded",
	"mailbox.export_deleted",
	"mailbox.export_expired",
] as const satisfies readonly AuditKind[];

export function isCountedKind(value: unknown): value is CountedKind {
	return COUNTED_KINDS.some((kind) => kind === value);
}

/** One day of the instance's activity: how many entries of each counted kind, none when zero. */
export interface ActivityDay {
	readonly day: Day;
	readonly counts: Readonly<Partial<Record<CountedKind, number>>>;
}

export interface InstanceFigures {
	/** How many people have each instance role. */
	readonly people: { readonly owner: number; readonly admin: number; readonly member: number };
	readonly mailboxes: number;
	/** Invitations not accepted, not revoked and not expired. */
	readonly invitationsWaiting: number;
	/** The last thirty UTC days, oldest first, every day present. */
	readonly activity: readonly ActivityDay[];
}
