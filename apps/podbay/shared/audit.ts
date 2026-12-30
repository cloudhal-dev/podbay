// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The instance's audit log as it is read (#11): the kinds of row there are, and the shape of a
 * row as `GET /api/v1/audit` answers it, for the Worker and the app alike.
 *
 * A row is never answered as it is stored. Its `detail` is free text each writer chose, so the
 * Worker reads it by its kind and answers only the fields named here, each checked for its type
 * (`workers/auth/audit.ts`): a field a writer adds later, whatever it holds, is not given on
 * until it is named here. Nothing here is a secret or a word of mail.
 */

/** Every kind of row a writer puts in the log, with who writes it. */
export const AUDIT_KINDS = [
	// The shell: setup, mailboxes, invitations, memberships, keys, recovery.
	"setup.owner_created",
	"mailbox.created",
	"mailbox.settings_updated",
	"mailbox.deleted",
	"invitation.created",
	"invitation.revoked",
	"invitation.accepted",
	"membership.set",
	"membership.removed",
	"key.created",
	"key.revoked",
	"recovery.issued",
	"recovery.used",
	// A recovery address and the links mailed there (ADR-0042, decision 16): by the person's id,
	// never by an address.
	"recovery_address.set",
	"recovery_address.proven",
	"recovery_address.removed",
	"reset.sent",
	"reset.used",
	// A person changed their own name: that they did, and neither name.
	"person.renamed",
	// The instance's setting of a mailbox's limit (ADR-0027, decision 4).
	"instance.storage_limit_changed",
	// Mail: what a mailbox's owners and members did to it as a whole.
	"mailbox.known_addresses_forgotten",
	"mailbox.rules_changed",
	"mailbox.sender_blocked",
	"mailbox.sender_unblocked",
	"mailbox.auto_reply_changed",
	"mailbox.image_sender_added",
	"mailbox.image_sender_removed",
	"mailbox.trusted_sender_added",
	"mailbox.trusted_sender_removed",
	// A message reported as phishing, and the mark taken off (ADR-0034): the mailbox and the
	// person, never an address, a subject or the message's id.
	"mailbox.phishing_reported",
	"mailbox.phishing_cleared",
	"mailbox.bulk",
	"mailbox.bulk_undone",
	// Mail: an address given to a mailbox or taken from it by someone who manages the instance.
	"mailbox.address_added",
	"mailbox.address_removed",
	// A mailbox's export (ADR-0032, decision 14): started, finished, failed, downloaded, deleted
	// and expired, each by its person; the mailbox's alarm writes the three it does by itself.
	"mailbox.export_started",
	"mailbox.export_finished",
	"mailbox.export_failed",
	"mailbox.export_downloaded",
	"mailbox.export_deleted",
	"mailbox.export_expired",
] as const;
export type AuditKind = (typeof AUDIT_KINDS)[number];

export function isAuditKind(value: unknown): value is AuditKind {
	return AUDIT_KINDS.some((kind) => kind === value);
}

/** The most rows one request answers, and how many it answers when it does not say. */
export const AUDIT_PAGE = 50;

/** A person of the instance. `name` and `email` are null when the account is gone. */
export interface AuditPerson {
	readonly id: string;
	readonly name: string | null;
	readonly email: string | null;
}

/** What a row is about. Each kind has one kind of target, or none. */
export type AuditTarget =
	| { readonly kind: "mailbox"; readonly address: string }
	| { readonly kind: "person"; readonly person: AuditPerson }
	/** The address the invitation was made for, or null when the invitation is gone. */
	| { readonly kind: "invitation"; readonly email: string | null }
	| { readonly kind: "key" };

/**
 * What a row says beyond its kind and target: only these fields, each only for the kinds that
 * write it. Never an address of a correspondent, a condition, a word of a reply or of a search,
 * a token, a key, a code or a hash.
 */
export interface AuditDetail {
	/** `invitation.created`: the role invited to. `membership.set`: the role given. */
	readonly role?: "admin" | "member" | "owner" | "sender" | "reader";
	/** `membership.*`: whose membership. */
	readonly person?: AuditPerson;
	/** `membership.*`: the person changed their own membership. */
	readonly self?: boolean;
	/** `membership.*`: made by someone who manages the instance and is not an owner of it. */
	readonly asManager?: boolean;
	/** `mailbox.created`: the creator made it for someone else. */
	readonly forAnother?: boolean;
	/** `key.created`: what the key may do. */
	readonly access?: "read" | "write";
	/** `recovery.issued`: issued by the operator with the setup token, not by a person. */
	readonly byOperator?: boolean;
	/** `mailbox.sender_blocked`, `mailbox.sender_unblocked`: a whole address or a domain. */
	readonly sender?: "address" | "domain";
	/** `mailbox.auto_reply_changed`: whether it is on after the change. */
	readonly enabled?: boolean;
	/** `mailbox.auto_reply_changed`: whether it answers only addresses written to (ADR-0023). */
	readonly knownOnly?: boolean;
	/** `mailbox.bulk`, `mailbox.bulk_undone`: how many conversations. */
	readonly conversations?: number;
	/**
	 * `mailbox.address_added`, `mailbox.address_removed`: the address given or taken (ADR-0036).
	 * An address of the instance's own, never a correspondent's.
	 */
	readonly address?: string;
	/** `mailbox.address_added`: the address was another mailbox's before (ADR-0036, question 3). */
	readonly wasAnothers?: boolean;
	/** `instance.storage_limit_changed`: the limit chosen, in bytes (ADR-0027, decision 4). */
	readonly storageLimit?: number;
	/** `mailbox.export_*`: how many messages the export holds (ADR-0032, decision 14). */
	readonly messages?: number;
	/** `mailbox.export_*`: the archive's size in bytes, once it has one. */
	readonly size?: number;
	/**
	 * `mailbox.deleted`: what went with the mailbox (ADR-0032, decision 15), in totals: the rows of
	 * its own database, the objects of the bucket, and its memberships.
	 */
	readonly removed?: {
		readonly rows: number;
		readonly objects: number;
		readonly memberships: number;
	};
}

export interface AuditRow {
	readonly id: string;
	readonly at: string;
	readonly action: AuditKind;
	/** Who did it, or null when nobody signed in did (the operator). */
	readonly actor: AuditPerson | null;
	readonly target: AuditTarget | null;
	readonly detail: AuditDetail;
}

export interface AuditPage {
	readonly rows: readonly AuditRow[];
	/** The `before` of the next page, older than every row here; null when there is none. */
	readonly next: string | null;
}
