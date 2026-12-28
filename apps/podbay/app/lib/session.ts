// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { ApiError } from "@podbay/client/requests";
import type { StorageLimit, StorageLimitSetting } from "@podbay/contract/storage-limit";
import { closeLive, forgetAllSearches, useUIStore } from "@podbay/mail/app";
/**
 * Sign-in, sign-out, setup and the signed-in person. Plain requests to the Worker: the session
 * lives in a cookie that scripts cannot read, so there is nothing to keep in the browser.
 */
import { type QueryClient, type QueryKey, useQuery } from "@tanstack/react-query";
import type { AuditPage } from "shared/audit";
import type { ChoicesAnswer, ChoicesChange } from "shared/choices";
import type { InstanceFigures } from "shared/figures";

export interface Me {
	user: { id: string; name: string; email: string };
	role: "owner" | "admin" | "member";
	security: {
		authenticatorApp: boolean;
		passkeys: number;
		/** The person must have the authenticator app: an owner or an administrator (ADR-0041). */
		required: boolean;
		/** The end of a grace that is running, or null. */
		graceUntil: string | null;
	};
	/**
	 * The person's recovery address outside Podbay (ADR-0042), or null when the instance offers
	 * none (the deployer has not set the address its own mail comes from).
	 */
	recovery: Recovery | null;
	mailboxes: { id: string; address: string; name: string; role: "owner" | "sender" | "reader" }[];
}

export interface Recovery {
	address: string | null;
	proven: boolean;
	/** The sending service refused a mail to it for a reason of the recipient. */
	unreachable: boolean;
}

/** What giving a recovery address answers: the address, and whether its code was mailed. */
export interface RecoveryGiven {
	recovery: Recovery | null;
	mailed: boolean;
	/** The service's code (or `instance-full`, `unknown`) when the code could not be mailed. */
	reason?: string;
}

/** Changes the person's own name. The answer is the name as it is kept. */
export function changeName(name: string): Promise<{ name: string }> {
	return call("/api/v1/me/name", { method: "PUT", body: JSON.stringify({ name }) });
}

/** Gives a recovery address and mails it a code; the same address again mails a new code. */
export function giveRecoveryAddress(address: string): Promise<RecoveryGiven> {
	return call("/api/v1/me/recovery-address", {
		method: "PUT",
		body: JSON.stringify({ address }),
	});
}

/** Proves the recovery address with the code mailed to it. */
export function proveRecoveryAddress(code: string): Promise<{ recovery: Recovery | null }> {
	return call("/api/v1/me/recovery-address/proof", {
		method: "POST",
		body: JSON.stringify({ code }),
	});
}

export async function removeRecoveryAddress(): Promise<void> {
	await call("/api/v1/me/recovery-address", { method: "DELETE" });
}

/** Asks for a link to choose a new password. The answer is the same whatever the address. */
export function askForReset(email: string): Promise<unknown> {
	return call("/api/reset/request", { method: "POST", body: JSON.stringify({ email }) });
}

/** Whether a link to choose a new password still works. */
export async function resetWorks(token: string): Promise<boolean> {
	try {
		await call("/api/reset/check", { method: "POST", body: JSON.stringify({ token }) });
		return true;
	} catch (error) {
		if (error instanceof ApiError && error.status === 410) return false;
		throw error;
	}
}

/** Sets a new password with a link mailed to the recovery address. */
export function chooseNewPassword(token: string, password: string): Promise<unknown> {
	return call("/api/reset/use", { method: "POST", body: JSON.stringify({ token, password }) });
}

/**
 * Whether the Worker holds this person until they set up the authenticator app (ADR-0041): it
 * must be theirs, it is off, and no grace runs. The Worker decides and answers each request
 * that is not open to them with `SECOND_STEP_REQUIRED`; this only leads the person there.
 */
export function isHeld(me: Me | null | undefined): boolean {
	return (
		me?.security.required === true &&
		!me.security.authenticatorApp &&
		me.security.graceUntil === null
	);
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(path, {
		...init,
		headers: { "Content-Type": "application/json", ...init?.headers },
	});
	const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
	if (!res.ok) {
		// Better Auth answers with `message`; Podbay's own routes with `error`.
		const error = typeof body.error === "string" ? body.error : body.message;
		throw new ApiError(res.status, {
			...body,
			error: typeof error === "string" ? error : undefined,
		});
	}
	return body as T;
}

export const sessionKeys = {
	me: ["session", "me"] as const,
	setup: ["session", "setup"] as const,
};

/**
 * After the session changed, every question asked before the change answered for the session
 * before it, so its answer is not waited for: it is cancelled, then asked again. Waiting would
 * not do: the query library hands a request still on its way to whoever asks again while the
 * query has no answer yet (a refetch cancels one only when there is an answer to keep), so a
 * "who am I" sent before signing in would come back "nobody" after it (#140).
 *
 * The changes of the session the app itself makes go through here: signing in (the sign-in
 * screen, an accepted invitation, the first owner's setup), a recovery, which ends every session,
 * and confirming who one is or changing the second step, which change what the session may do
 * (`only`: the person alone). Signing out clears everything instead (`queryClient.clear()`),
 * which no answer on its way can reach.
 *
 * Without `only` someone may have signed in who is not the person before them, in a tab that was
 * never loaded again. What the one before had read is dropped, not asked again: every answer no
 * screen is showing, and the message they were writing or answering, whose text the mail screens
 * hold outside the query library. Here and not at signing out, because a session can also end by
 * itself, and because here the message's form is surely gone and cannot put it back.
 *
 * A session that ends by itself or in another browser is
 * not a change the app makes: nothing here is called for it.
 */
export async function sessionChanged(client: QueryClient, only?: QueryKey): Promise<void> {
	const filters = only === undefined ? {} : { queryKey: only };
	await client.cancelQueries(filters);
	if (only === undefined) {
		client.removeQueries({ type: "inactive" });
		useUIStore.getState().forgetMail();
	}
	await client.invalidateQueries(filters);
}

/** The signed-in person, or null when there is no session. */
export function useMe() {
	return useQuery({
		queryKey: sessionKeys.me,
		queryFn: async (): Promise<Me | null> => {
			try {
				return await call<Me>("/api/v1/me");
			} catch (error) {
				if (error instanceof ApiError && error.status === 401) return null;
				throw error;
			}
		},
		staleTime: 60_000,
		retry: false,
	});
}

export function useSetupStatus() {
	return useQuery({
		queryKey: sessionKeys.setup,
		queryFn: () => call<{ needsSetup: boolean }>("/api/setup/status"),
		staleTime: 60_000,
	});
}

/** The signed-in person's choices as their account keeps them (ADR-0012). */
export function fetchChoices(): Promise<ChoicesAnswer> {
	return call<ChoicesAnswer>("/api/v1/me/choices");
}

/** Sends the choices that changed. The answer is the whole document, as the account has it now. */
export function saveChoices(change: ChoicesChange): Promise<ChoicesAnswer> {
	return call<ChoicesAnswer>("/api/v1/me/choices", {
		method: "PUT",
		body: JSON.stringify(change),
	});
}

export function signIn(email: string, password: string): Promise<unknown> {
	return call("/api/auth/sign-in/email", {
		method: "POST",
		body: JSON.stringify({ email, password }),
	});
}

export function signOut(): Promise<unknown> {
	// Nothing goes on listening for a person who left (ADR-0013, decision 13). The server does
	// not rely on this: a connection is told nothing five minutes after it was allowed.
	closeLive();
	// Signing out forgets every past search of the account in this browser (ADR-0026, decision 6).
	forgetAllSearches();
	return call("/api/auth/sign-out", { method: "POST", body: "{}" });
}

export function createFirstOwner(input: {
	token: string;
	name: string;
	email: string;
	password: string;
}): Promise<unknown> {
	return call("/api/setup/owner", { method: "POST", body: JSON.stringify(input) });
}

export interface CreatedInvitation {
	id: string;
	email: string;
	role: "admin" | "member";
	expiresAt: string;
	/** Shown once. The token in it is not stored anywhere. */
	link: string;
}

export function invite(email: string, role: "admin" | "member"): Promise<CreatedInvitation> {
	return call("/api/v1/invitations", { method: "POST", body: JSON.stringify({ email, role }) });
}

/** The address an invitation link is for, or null when the link is not valid any more. */
export async function invitationFor(token: string): Promise<{ email: string } | null> {
	try {
		return await call<{ email: string }>(`/api/invitations/${encodeURIComponent(token)}`);
	} catch (error) {
		if (error instanceof ApiError && error.status === 404) return null;
		throw error;
	}
}

export function acceptInvitation(token: string, name: string, password: string): Promise<unknown> {
	return call(`/api/invitations/${encodeURIComponent(token)}/accept`, {
		method: "POST",
		body: JSON.stringify({ name, password }),
	});
}

export interface Person {
	id: string;
	name: string;
	email: string;
	role: "owner" | "admin" | "member";
}

/** Everyone on the instance. For owners and administrators. */
export function listPeople(): Promise<Person[]> {
	return call("/api/v1/users");
}

/** A mailbox a person is a member of: its address, its name, as what, and since when. */
export interface PersonMailbox {
	id: string;
	address: string;
	name: string;
	role: "owner" | "sender" | "reader";
	addedAt: string;
}

/** The mailboxes a person is a member of. For owners and administrators; no mail. */
export function listMailboxesOf(userId: string): Promise<PersonMailbox[]> {
	return call(`/api/v1/users/${encodeURIComponent(userId)}/mailboxes`);
}

/** The instance's figures (ADR-0019): counts, and its activity by kind and day. No mail. */
export function readInstanceFigures(): Promise<InstanceFigures> {
	return call("/api/v1/instance/figures");
}

/** The limit of a mailbox's size the instance is set to (ADR-0027, decision 4). */
export function readStorageLimit(): Promise<StorageLimitSetting> {
	return call("/api/v1/instance/storage-limit");
}

/** Sets it. Needs fresh proof: called through `useFreshProof`. */
export function writeStorageLimit(limit: StorageLimit): Promise<StorageLimitSetting> {
	return call("/api/v1/instance/storage-limit", {
		method: "PUT",
		body: JSON.stringify({ limit }),
	});
}

/** What the audit log is filtered by; each is an exact match, and `before` is a page's `next`. */
export interface AuditFilter {
	actor?: string;
	mailbox?: string;
	action?: string;
	before?: string;
	/** How many rows, 1 to 50; 50 when it does not say. */
	limit?: number;
}

/** One page of the instance's audit log, newest first. For owners and administrators. */
export function readAuditLog(filter: AuditFilter): Promise<AuditPage> {
	// The filter is in the body: it may name a mailbox by its address, which no URL carries.
	const asked = Object.fromEntries(Object.entries(filter).filter(([, value]) => value));
	return call("/api/v1/audit", { method: "POST", body: JSON.stringify(asked) });
}

/** An invitation as the people who manage the instance see it: never its link or token. */
export interface Invitation {
	id: string;
	email: string;
	role: "admin" | "member";
	expiresAt: string;
	createdAt: string;
	state: "pending" | "accepted" | "revoked" | "expired";
}

/** The invitations of the instance, newest first. For owners and administrators. */
export function listInvitations(): Promise<Invitation[]> {
	return call("/api/v1/invitations");
}

/** Withdraws an invitation that waits: its link stops working. */
export function withdrawInvitation(id: string): Promise<unknown> {
	return call(`/api/v1/invitations/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export interface RecoveryLink {
	email: string;
	expiresAt: string;
	/** Shown once. The token in it is not stored anywhere. */
	link: string;
}

/** A recovery link for another person, to pass on by a channel you trust. */
export function issueRecovery(userId: string): Promise<RecoveryLink> {
	return call(`/api/v1/users/${encodeURIComponent(userId)}/recovery`, {
		method: "POST",
		body: "{}",
	});
}

/** A recovery link for an owner, by the person who holds the instance's setup token. */
export function issueOwnerRecovery(token: string, email: string): Promise<RecoveryLink> {
	return call("/api/setup/recovery", { method: "POST", body: JSON.stringify({ token, email }) });
}

/** The address a recovery link is for, or null when the link is not valid any more. */
export async function recoveryFor(token: string): Promise<{ email: string } | null> {
	try {
		return await call<{ email: string }>(`/api/recovery/${encodeURIComponent(token)}`);
	} catch (error) {
		if (error instanceof ApiError && error.status === 404) return null;
		throw error;
	}
}

export function redeemRecovery(token: string, password: string): Promise<unknown> {
	return call(`/api/recovery/${encodeURIComponent(token)}`, {
		method: "POST",
		body: JSON.stringify({ password }),
	});
}
