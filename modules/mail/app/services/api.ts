// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import type {
	AddressesAnswer,
	AliasGiven,
	AutoReply,
	AutoReplyAnswer,
	BlockedSender,
	BulkChange,
	BulkCountAnswer,
	BulkFilter,
	BulkStepAnswer,
	BulkUndoAnswer,
	BulkUnit,
	DeletionReport,
	EmptyAnswer,
	EmptyCountAnswer,
	ExportAnswer,
	ImageSender,
	ImageSendersAnswer,
	KnownAddressesAnswer,
	MailboxFigures,
	MailboxStorage,
	OriginalAnswer,
	Rule,
	RulesAnswer,
	SendAnswer,
} from "../../shared/index";
import type { Template, TemplatesAnswer } from "../../shared/templates";
import { t } from "../i18n/index";
import { SOMETHING_FAILED, wordsForCode } from "../lib/refusal-words";
import type {
	AccessKey,
	CreatedAccessKey,
	Email,
	Folder,
	Label,
	Mailbox,
	MailboxRole,
	ManagerChanges,
	Member,
	MemberChange,
	RegistryMailbox,
} from "../types/index";

const REQUEST_TIMEOUT_MS = 30_000;

/**
 * A refusal from the Worker. Its message is the app's own words for the answer's code, in the
 * person's language, never the English `error` of the answer (#39): `body` keeps both.
 */
export class ApiError extends Error {
	status: number;
	body: Record<string, unknown>;

	constructor(status: number, body: Record<string, unknown>) {
		super(wordsForCode(body.code) ?? t(SOMETHING_FAILED));
		this.name = "ApiError";
		this.status = status;
		this.body = body;
	}
}

/**
 * What to tell a person about a failure: the app's words for the Worker's code when it gave one
 * the app knows, and otherwise `fallback`, the words of the place it happened. Never the
 * Worker's English, and never what a script error said.
 */
/**
 * Words the app made itself, already in the person's language (`t()`), carried by an error
 * thrown on the app's own way: `refusalWords` shows them as they are. The Worker's English never
 * travels in one: a refusal from the Worker is an `ApiError`.
 */
export class Said extends Error {}

export function refusalWords(error: unknown, fallback: string = t(SOMETHING_FAILED)): string {
	if (error instanceof Said) return error.message;
	return (error instanceof ApiError ? wordsForCode(error.body.code) : null) ?? fallback;
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

	// Combine caller signal (e.g. TanStack Query abort) with our timeout signal
	const signal = options.signal
		? AbortSignal.any([options.signal, controller.signal])
		: controller.signal;

	try {
		const res = await fetch(url, {
			...options,
			signal,
			headers: {
				"Content-Type": "application/json",
				...(options.headers as Record<string, string>),
			},
		});

		if (!res.ok) {
			const body = await res.json().catch(() => ({}));
			throw new ApiError(res.status, body as Record<string, unknown>);
		}

		if (res.status === 204) return undefined as T;

		const contentType = res.headers.get("content-type") ?? "";
		if (contentType.includes("application/json")) {
			return res.json() as Promise<T>;
		}
		return res.blob() as unknown as T;
	} finally {
		clearTimeout(timeout);
	}
}

/** Where an export is downloaded from: a POST, as a form from the app's own page (ADR-0032). */
export function exportDownloadPath(mailboxId: string, exportId: string): string {
	return `/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/exports/${encodeURIComponent(exportId)}/download`;
}

function get<T>(
	url: string,
	opts?: { params?: Record<string, string>; responseType?: string; signal?: AbortSignal },
) {
	const query = opts?.params ? `?${new URLSearchParams(opts.params)}` : "";
	return request<T>(`${url}${query}`, {
		method: "GET",
		signal: opts?.signal,
		...(opts?.responseType === "blob" ? { headers: { Accept: "*/*" } } : {}),
	});
}

function post<T>(url: string, body?: unknown, opts?: { signal?: AbortSignal }) {
	return request<T>(url, {
		method: "POST",
		signal: opts?.signal,
		body: body != null ? JSON.stringify(body) : undefined,
	});
}

function put<T>(url: string, body?: unknown) {
	return request<T>(url, {
		method: "PUT",
		body: body != null ? JSON.stringify(body) : undefined,
	});
}

function del<T>(url: string, body?: unknown) {
	return request<T>(url, {
		method: "DELETE",
		body: body != null ? JSON.stringify(body) : undefined,
	});
}

/**
 * Sends the bytes of a declared file. Not `fetch`: a person waits for megabytes here, and only
 * this way says how far it is.
 */
function uploadDraftFile(
	mailboxId: string,
	draftId: string,
	fileId: string,
	file: File,
	onProgress: (part: number) => void,
	signal?: AbortSignal,
): Promise<void> {
	return new Promise((resolve, reject) => {
		const upload = new XMLHttpRequest();
		// A file taken away stops travelling; the caller removes what was declared.
		upload.onabort = () => reject(new DOMException("The upload was stopped.", "AbortError"));
		signal?.addEventListener("abort", () => upload.abort(), { once: true });
		upload.open("PUT", `/api/v1/mailboxes/${mailboxId}/drafts/${draftId}/attachments/${fileId}`);
		upload.setRequestHeader("Content-Type", "application/octet-stream");
		upload.upload.onprogress = (event) => {
			if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
		};
		upload.onerror = () => reject(new ApiError(0, {}));
		upload.onload = () => {
			if (upload.status >= 200 && upload.status < 300) return resolve();
			let body: Record<string, unknown> = {};
			try {
				body = JSON.parse(upload.responseText) as Record<string, unknown>;
			} catch {
				// An answer that is not JSON says nothing more than its status.
			}
			reject(new ApiError(upload.status, body));
		};
		upload.send(file);
	});
}

// ---------- Typed response shapes ----------

/** What a save of a draft carries. */
export interface DraftToSave {
	to?: string;
	cc?: string;
	bcc?: string;
	subject?: string;
	body: string;
	in_reply_to?: string;
	thread_id?: string;
	/** The names the person gave recipients: an address in lower case to its name (ADR-0024). */
	recipient_names?: Record<string, string>;
	/** The address it is written from, one of the mailbox's; its own when left out (ADR-0036). */
	from?: string;
}

/** A file of a draft, as the Worker shows it once it is declared or copied. */
export interface DraftFileShown {
	id: string;
	filename: string;
	type: string;
	size: number;
	/** A picture in the text: the content id its `cid:` names (ADR-0044). */
	content_id?: string;
}

/**
 * Why a file of another message was not copied into the draft. `kind` and `spam` are only for
 * the pictures of an earlier message's text (ADR-0044, decision 17).
 */
export type DraftFileLeft = "risk" | "size" | "count" | "missing" | "kind" | "spam";

interface EmailListResponse {
	emails: Email[];
	totalCount: number;
}

// ---------- API client ----------

export const api = {
	// Config
	getConfig: () =>
		get<{
			domains: string[];
			emailAddresses: string[];
			features: { agent: boolean; mcp: boolean };
		}>("/api/v1/config"),

	// Keys for programs
	listKeys: () => get<AccessKey[]>("/api/v1/keys"),
	createKey: (key: {
		name: string;
		access: "read" | "write";
		mailboxes: string[];
		expiresInDays?: number;
	}) => post<CreatedAccessKey>("/api/v1/keys", key),
	revokeKey: (keyId: string) => del<void>(`/api/v1/keys/${encodeURIComponent(keyId)}`),

	// The signed-in person's own templates (ADR-0025)
	listTemplates: () => get<TemplatesAnswer>("/api/v1/me/templates"),
	getTemplate: (id: string) => get<Template>(`/api/v1/me/templates/${encodeURIComponent(id)}`),
	createTemplate: (template: { name: string; html: string }) =>
		post<Template>("/api/v1/me/templates", template),
	updateTemplate: (id: string, change: { name?: string; html?: string }) =>
		put<Template>(`/api/v1/me/templates/${encodeURIComponent(id)}`, change),
	deleteTemplate: (id: string) => del<void>(`/api/v1/me/templates/${encodeURIComponent(id)}`),

	// Members of a mailbox
	listMembers: (mailboxId: string) =>
		get<Member[]>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/members`),
	memberHistory: (mailboxId: string) =>
		get<MemberChange[]>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/members/history`),
	/** Member changes made by someone who was not an owner, not yet seen by this owner (#13). */
	managerChanges: (mailboxId: string) =>
		get<ManagerChanges>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/manager-changes`),
	/** Marks them seen up to `upTo`, for the signed-in owner only. */
	managerChangesSeen: (mailboxId: string, upTo: string) =>
		post<ManagerChanges>(
			`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/manager-changes/seen`,
			{ upTo },
		),
	addMember: (mailboxId: string, email: string, role: MailboxRole) =>
		post<Member[]>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/members`, { email, role }),
	setMemberRole: (mailboxId: string, userId: string, role: MailboxRole) =>
		put<Member[]>(
			`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/members/${encodeURIComponent(userId)}`,
			{ role },
		),
	removeMember: (mailboxId: string, userId: string) =>
		del<void>(
			`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/members/${encodeURIComponent(userId)}`,
		),
	/** Every mailbox on the instance. For owners and administrators. */
	listRegistry: () => get<RegistryMailbox[]>("/api/v1/registry/mailboxes"),
	/** A mailbox's own figures (ADR-0019), for its members: counts by day, no word of mail. */
	getFigures: (mailboxId: string) =>
		get<MailboxFigures>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/figures`),
	/** A mailbox's addresses and what the instance has seen of each (ADR-0036). For managers. */
	listAddresses: (mailboxId: string) =>
		get<AddressesAnswer>(`/api/v1/registry/mailboxes/${encodeURIComponent(mailboxId)}/addresses`),
	/** Gives the mailbox an alias. Needs fresh proof. */
	giveAddress: (mailboxId: string, address: string) =>
		post<AliasGiven>(`/api/v1/registry/mailboxes/${encodeURIComponent(mailboxId)}/addresses`, {
			address,
		}),
	/** Takes an alias from the mailbox. Needs fresh proof. */
	takeAddress: (mailboxId: string, address: string) =>
		del<void>(
			`/api/v1/registry/mailboxes/${encodeURIComponent(mailboxId)}/addresses/${encodeURIComponent(address)}`,
		),
	/** How full a mailbox is (ADR-0027, decision 10), for its members. */
	getStorage: (mailboxId: string) =>
		get<MailboxStorage>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/storage`),

	// Mailboxes
	listMailboxes: () => get<Mailbox[]>("/api/v1/mailboxes"),
	createMailbox: (email: string, name: string, settings?: unknown) =>
		post<Mailbox>("/api/v1/mailboxes", { email, name, settings }),
	getMailbox: (mailboxId: string) => get<Mailbox>(`/api/v1/mailboxes/${mailboxId}`),
	/** Refused with 409 when `rev` is not the stored one (`SETTINGS_STALE`, #32). */
	updateMailbox: (mailboxId: string, settings: unknown, rev: number) =>
		put<Mailbox>(`/api/v1/mailboxes/${mailboxId}`, { settings, rev }),
	/** What deleting it removed (ADR-0032, decision 15); refused with `DELETE_UNFINISHED` when something is left. */
	deleteMailbox: (mailboxId: string) => del<DeletionReport>(`/api/v1/mailboxes/${mailboxId}`),

	// The export of a mailbox (ADR-0032): an owner's, and only ever the asker's own.
	listExports: (mailboxId: string) =>
		get<ExportAnswer[]>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/exports`),
	/** Needs fresh proof; refused with `EXPORT_RUNNING` while one is being made. */
	askExport: (mailboxId: string) =>
		post<ExportAnswer>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/exports`, {}),
	deleteExport: (mailboxId: string, exportId: string) =>
		del<void>(
			`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/exports/${encodeURIComponent(exportId)}`,
		),
	/**
	 * Asks whether the download would be served now, without the bytes: the same route, in JSON.
	 * It needs fresh proof, so `useFreshProof()` asks for it here, before the form is posted.
	 */
	checkExportDownload: (mailboxId: string, exportId: string) =>
		post<void>(exportDownloadPath(mailboxId, exportId), { check: true }),

	// Emails
	listEmails: (
		mailboxId: string,
		params: Record<string, string>,
		opts?: { signal?: AbortSignal },
	) =>
		get<EmailListResponse | Email[]>(`/api/v1/mailboxes/${mailboxId}/emails`, {
			params,
			signal: opts?.signal,
		}),
	/** The mailbox takes the message: it waits, and has not left yet (ADR-0016). */
	sendEmail: (mailboxId: string, email: unknown) =>
		post<SendAnswer>(`/api/v1/mailboxes/${mailboxId}/emails`, email),
	/** Takes a waiting message back into Drafts, or the mark off one that was not sent. */
	unsend: (mailboxId: string, id: string) =>
		post<{ id: string; status: "draft" }>(`/api/v1/mailboxes/${mailboxId}/emails/${id}/unsend`),
	/** Gives a waiting message a new time; without one it is sent now. */
	reschedule: (mailboxId: string, id: string, sendAt?: string) =>
		post<SendAnswer>(
			`/api/v1/mailboxes/${mailboxId}/emails/${id}/reschedule`,
			sendAt === undefined ? {} : { send_at: sendAt },
		),
	getEmail: (mailboxId: string, id: string, opts?: { signal?: AbortSignal }) =>
		get<Email>(`/api/v1/mailboxes/${mailboxId}/emails/${id}`, { signal: opts?.signal }),
	/** The first part of a received message's original, as text (ADR-0015). */
	getOriginal: (mailboxId: string, id: string, opts?: { signal?: AbortSignal }) =>
		get<OriginalAnswer>(`/api/v1/mailboxes/${mailboxId}/emails/${id}/original`, {
			signal: opts?.signal,
		}),
	updateEmail: (mailboxId: string, id: string, data: unknown) =>
		put<Email>(`/api/v1/mailboxes/${mailboxId}/emails/${id}`, data),
	deleteEmail: (mailboxId: string, id: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/emails/${id}`),
	/** Deletes one batch of what Trash or Spam held at `before`; call again while `more`. */
	emptyPlace: (mailboxId: string, place: string, before?: string) =>
		post<EmptyAnswer>(
			`/api/v1/mailboxes/${mailboxId}/folders/${place}/empty`,
			before === undefined ? {} : { before },
		),
	/**
	 * Deletes the ticked lines of Trash or Spam for good, each line whole, in one request; only a
	 * line of very many messages answers `more`, and is asked for again with the same `before`.
	 */
	deleteLines: (
		mailboxId: string,
		place: string,
		body: { ids: string[]; unit: BulkUnit; before?: string },
	) => post<EmptyAnswer>(`/api/v1/mailboxes/${mailboxId}/folders/${place}/empty`, body),
	/** Counts what a search finds in Trash or Spam, and deletes nothing. */
	countFound: (mailboxId: string, place: string, filter: BulkFilter) =>
		post<EmptyCountAnswer>(`/api/v1/mailboxes/${mailboxId}/folders/${place}/empty`, { filter }),
	/**
	 * Deletes one batch of what a search found in Trash or Spam at `before`; `expect` is how many
	 * messages the person was shown, less what went since. Call again while `more`.
	 */
	deleteFound: (
		mailboxId: string,
		place: string,
		body: { filter: BulkFilter; before: string; expect: number },
	) => post<EmptyAnswer>(`/api/v1/mailboxes/${mailboxId}/folders/${place}/empty`, body),
	/** One request for the ticked lines: it acts at once and says what it changed (ADR-0014). */
	actOnLines: (mailboxId: string, body: { ids: string[]; unit: BulkUnit; change: BulkChange }) =>
		post<BulkStepAnswer>(`/api/v1/mailboxes/${mailboxId}/bulk`, body),
	/** Counts what a filter finds and changes nothing; `runDeed` then acts on what was counted. */
	askDeed: (mailboxId: string, body: { filter: BulkFilter; unit: BulkUnit; change: BulkChange }) =>
		post<BulkCountAnswer>(`/api/v1/mailboxes/${mailboxId}/bulk`, body),
	/** One step of a counted deed; call again while `more`. */
	runDeed: (mailboxId: string, deed: string) =>
		post<BulkStepAnswer>(`/api/v1/mailboxes/${mailboxId}/bulk/${deed}/run`),
	/** One step of taking a deed back, from the mailbox's record; call again while `more`. */
	undoDeed: (mailboxId: string, deed: string) =>
		post<BulkUndoAnswer>(`/api/v1/mailboxes/${mailboxId}/bulk/${deed}/undo`),
	/** Takes what of a conversation is in the Inbox to Snoozed until a time (ADR-0010). */
	snooze: (mailboxId: string, id: string, until: string) =>
		post<{ status: "snoozed"; messages: number; until: string }>(
			`/api/v1/mailboxes/${mailboxId}/emails/${id}/snooze`,
			{ until },
		),
	/** Brings what of a conversation is in Snoozed back now. */
	unsnooze: (mailboxId: string, id: string) =>
		post<{ status: "unsnoozed"; messages: number }>(
			`/api/v1/mailboxes/${mailboxId}/emails/${id}/unsnooze`,
		),
	/** Mutes a conversation: every message carries the mark, and the Inbox's go to Archive. */
	mute: (mailboxId: string, id: string) =>
		post<{ status: "muted"; messages: number; archived: number }>(
			`/api/v1/mailboxes/${mailboxId}/emails/${id}/mute`,
		),
	unmute: (mailboxId: string, id: string) =>
		post<{ status: "unmuted"; messages: number }>(
			`/api/v1/mailboxes/${mailboxId}/emails/${id}/unmute`,
		),
	/**
	 * Reports a received message as phishing (ADR-0034): the mailbox marks it for everyone in it
	 * and moves it to Spam. Nothing is sent anywhere.
	 */
	reportPhishing: (mailboxId: string, id: string) =>
		post<{ status: "reported"; marked: boolean; moved: boolean }>(
			`/api/v1/mailboxes/${mailboxId}/emails/${id}/phishing`,
		),
	/** Takes the mark off, an owner's; the message stays where it is. */
	clearPhishing: (mailboxId: string, id: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/emails/${id}/phishing`),
	moveEmail: (mailboxId: string, id: string, folderId: string) =>
		post<void>(`/api/v1/mailboxes/${mailboxId}/emails/${id}/move`, { folderId }),
	getThread: (mailboxId: string, threadId: string, opts?: { signal?: AbortSignal }) =>
		get<Email[]>(`/api/v1/mailboxes/${mailboxId}/threads/${threadId}`, { signal: opts?.signal }),
	markThreadRead: (mailboxId: string, threadId: string) =>
		post<void>(`/api/v1/mailboxes/${mailboxId}/threads/${threadId}/read`),
	getAttachment: (mailboxId: string, emailId: string, attachmentId: string) =>
		get<Blob>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/attachments/${attachmentId}`, {
			responseType: "blob",
		}),
	/** Makes a draft, or with `id` saves over the draft that has it (ADR-0011). */
	saveDraft: (mailboxId: string, draft: DraftToSave, id?: string) =>
		id === undefined
			? post<{ id: string }>(`/api/v1/mailboxes/${mailboxId}/drafts`, draft)
			: put<{ id: string }>(`/api/v1/mailboxes/${mailboxId}/drafts/${id}`, draft),
	/** Declares a file of a draft; its bytes follow with `uploadDraftFile`. */
	declareDraftFile: (mailboxId: string, draftId: string, file: File) =>
		post<DraftFileShown>(`/api/v1/mailboxes/${mailboxId}/drafts/${draftId}/attachments`, {
			filename: file.name,
			type: file.type || "application/octet-stream",
			size: file.size,
		}),
	/**
	 * Declares a picture in the text of a draft (ADR-0044, decision 6): the Worker gives it its
	 * content id, and reads its kind from its bytes, which follow with `uploadDraftFile`.
	 */
	declareDraftPicture: (
		mailboxId: string,
		draftId: string,
		picture: { name: string; size: number },
	) =>
		post<DraftFileShown & { content_id: string }>(
			`/api/v1/mailboxes/${mailboxId}/drafts/${draftId}/attachments`,
			{
				filename: picture.name,
				type: "application/octet-stream",
				size: picture.size,
				inline: true,
			},
		),
	uploadDraftFile,
	removeDraftFile: (mailboxId: string, draftId: string, fileId: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/drafts/${draftId}/attachments/${fileId}`),
	/** Copies files of another message of the mailbox into a draft, inside the account. */
	copyDraftFiles: (
		mailboxId: string,
		draftId: string,
		body: { emailId: string; attachmentIds: string[]; acknowledged?: boolean; inline?: boolean },
	) =>
		post<{ copied: DraftFileShown[]; left: { id: string; reason: DraftFileLeft }[] }>(
			`/api/v1/mailboxes/${mailboxId}/drafts/${draftId}/attachments/copy`,
			body,
		),
	replyToEmail: (mailboxId: string, emailId: string, email: unknown) =>
		post<SendAnswer>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/reply`, email),
	forwardEmail: (mailboxId: string, emailId: string, email: unknown) =>
		post<SendAnswer>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/forward`, email),

	// Folders
	listFolders: (mailboxId: string) => get<Folder[]>(`/api/v1/mailboxes/${mailboxId}/folders`),
	// Mail that arrived and is not filed yet (ADR-0030): how much, and since when; nothing of it.
	waitingArrivals: (mailboxId: string) =>
		get<{ waiting: number; oldest: string | null }>(`/api/v1/mailboxes/${mailboxId}/arrivals`),

	// Labels (ADR-0007)
	listLabels: (mailboxId: string) => get<Label[]>(`/api/v1/mailboxes/${mailboxId}/labels`),
	createLabel: (mailboxId: string, label: { name: string; color: number }) =>
		post<Label>(`/api/v1/mailboxes/${mailboxId}/labels`, label),
	updateLabel: (mailboxId: string, id: string, change: { name?: string; color?: number }) =>
		put<Label>(`/api/v1/mailboxes/${mailboxId}/labels/${id}`, change),
	deleteLabel: (mailboxId: string, id: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/labels/${id}`),

	// The addresses this mailbox has written to (ADR-0012)
	completeAddress: (mailboxId: string, typed: string, opts?: { signal?: AbortSignal }) =>
		get<KnownAddressesAnswer>(`/api/v1/mailboxes/${mailboxId}/known-addresses`, {
			params: { q: typed },
			signal: opts?.signal,
		}),
	forgetKnownAddress: (mailboxId: string, id: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/known-addresses/${encodeURIComponent(id)}`),
	forgetKnownAddresses: (mailboxId: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/known-addresses`),

	// The rules for incoming mail (ADR-0008). A sender is named in the body of a request,
	// never in its address.
	getRules: (mailboxId: string) => get<RulesAnswer>(`/api/v1/mailboxes/${mailboxId}/rules`),
	saveRules: (mailboxId: string, rules: (Omit<Rule, "id"> & { id?: string })[]) =>
		put<RulesAnswer>(`/api/v1/mailboxes/${mailboxId}/rules`, { rules }),
	blockSender: (mailboxId: string, sender: string, kind?: "address" | "domain") =>
		post<BlockedSender>(`/api/v1/mailboxes/${mailboxId}/blocked-senders`, {
			sender,
			...(kind === undefined ? {} : { kind }),
		}),
	unblockSender: (mailboxId: string, sender: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/blocked-senders`, { sender }),
	getAutoReply: (mailboxId: string) =>
		get<AutoReplyAnswer>(`/api/v1/mailboxes/${mailboxId}/auto-reply`),
	saveAutoReply: (mailboxId: string, reply: AutoReply) =>
		put<AutoReplyAnswer>(`/api/v1/mailboxes/${mailboxId}/auto-reply`, reply),
	// The addresses whose remote images are shown (ADR-0021), named in the body as well.
	getImageSenders: (mailboxId: string) =>
		get<ImageSendersAnswer>(`/api/v1/mailboxes/${mailboxId}/image-senders`),
	addImageSender: (mailboxId: string, sender: string) =>
		post<ImageSender>(`/api/v1/mailboxes/${mailboxId}/image-senders`, { sender }),
	removeImageSender: (mailboxId: string, sender: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/image-senders`, { sender }),

	// Search
	searchEmails: (mailboxId: string, params: Record<string, string>) =>
		get<EmailListResponse | Email[]>(`/api/v1/mailboxes/${mailboxId}/search`, { params }),
};

export default api;
