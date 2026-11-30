// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { useKumoToastManager } from "@cloudflare/kumo";
import {
	Folders,
	isAddressOf,
	MAX_RECIPIENTS,
	NO_TEXT_STYLE,
	namesFor,
	type RecipientNames,
	startingFrom,
	storedNames,
	type TextStyleNames,
} from "@podbay/mail/shared";
import { useRouter } from "@tanstack/react-router";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useDisplay } from "~/hooks/useDisplay";
import { type DraftFile, type LeftBehind, useDraftFiles } from "~/hooks/useDraftFiles";
import { useKnownAddresses } from "~/hooks/useKnownAddresses";
import { type SendRoute, useSending } from "~/hooks/useSending";
import { type ComposeOptions, useUIStore } from "~/hooks/useUIStore";
import { quoteLanguage, t } from "~/i18n";
import { buildReplyAllFields } from "~/lib/answer-fields";
import { mailboxOfPath, sameMailbox } from "~/lib/mailbox-path";
import { sameWords, signatureBlock, startingSignature, withSignature } from "~/lib/signatures";
import { inTextStyle } from "~/lib/text-style-block";
import {
	buildQuotedReplyBlock,
	escapeHtml,
	formatComposeDate,
	htmlToPlainText,
	splitEmailList,
	stripHtml,
	toEmailListValue,
} from "~/lib/utils";
import { useDeleteEmail, useInvalidateEmailData, useSaveDraft } from "~/queries/emails";
import { useMailbox } from "~/queries/mailboxes";
import api, { ApiError, refusalWords } from "~/services/api";
import type { Email } from "~/types";

/** How long after the last change what is written is saved by itself. */
const AUTOSAVE_AFTER_MS = 2500;

interface ComposeFormFields {
	to: string;
	cc: string;
	bcc: string;
	showCcBcc: boolean;
	subject: string;
	body: string;
}

const EMPTY_FIELDS: ComposeFormFields = {
	to: "",
	cc: "",
	bcc: "",
	showCcBcc: false,
	subject: "",
	body: "",
};

function getPrefixedSubject(subject: string, prefix: "Re" | "Fwd") {
	const expectedPrefix = `${prefix}: `;
	return subject.startsWith(expectedPrefix) ? subject : `${expectedPrefix}${subject}`;
}

function buildForwardBody(
	original: NonNullable<ReturnType<typeof useUIStore.getState>["composeOptions"]["originalEmail"]>,
	sigBlock: string,
) {
	const safeSender = escapeHtml(original.sender);
	const safeSubject = escapeHtml(original.subject);
	const safeBody = escapeHtml(stripHtml(original.body || "")).replace(/\n/g, "<br>");

	return `<p><br></p>${sigBlock ? `${sigBlock}<br>` : ""}<div style="border: 1px solid #ddd; padding: 1em; background-color: #f9f9f9; margin: 1em 0;"><strong>${escapeHtml(t("Forwarded message:"))}</strong><br><strong>${escapeHtml(t("From:"))}</strong> ${safeSender}<br><strong>${escapeHtml(t("Date:"))}</strong> ${formatComposeDate(original.date, quoteLanguage())}<br><strong>${escapeHtml(t("Subject:"))}</strong> ${safeSubject}<br><br>${safeBody}</div>`;
}

/** The signature's block a new message and an answer start with, "" for none (ADR-0022). */
interface StartingBlocks {
	readonly new: string;
	readonly answer: string;
}

/** Whether a message starts with the signature for answers or the one for new messages. */
function startingKind(
	composeOptions: ReturnType<typeof useUIStore.getState>["composeOptions"],
): "new" | "answer" {
	const { originalEmail: original, mode } = composeOptions;
	const answers = mode === "reply" || mode === "reply-all" || mode === "forward";
	return original && answers ? "answer" : "new";
}

/**
 * The fields a message begins with. A new message, an answer, an answer to all and a forward
 * begin inside the block of the person's text style, with all of it inside: the line to write
 * on, the signature and the quoted text (ADR-0043, decision 7). A draft keeps the style it has
 * (decision 9), whatever the choice says since.
 */
export function buildInitialComposeFields(
	composeOptions: ReturnType<typeof useUIStore.getState>["composeOptions"],
	mailboxEmail: string | readonly string[] | undefined,
	blocks: StartingBlocks,
	style: TextStyleNames = NO_TEXT_STYLE,
): ComposeFormFields {
	const fields = unstyledFields(composeOptions, mailboxEmail, blocks);
	if (composeOptions.draftEmail) return fields;
	return { ...fields, body: inTextStyle(fields.body, style) };
}

function unstyledFields(
	composeOptions: ReturnType<typeof useUIStore.getState>["composeOptions"],
	mailboxEmail: string | readonly string[] | undefined,
	blocks: StartingBlocks,
): ComposeFormFields {
	const { draftEmail: draft, originalEmail: original, mode } = composeOptions;
	// A draft keeps the signature it has (decision 9); a reply, a reply to all and a forward
	// start with the one chosen for answers, anything else with the one for new messages.
	const sigBlock = blocks[startingKind(composeOptions)];

	if (draft) {
		return {
			to: draft.recipient || "",
			cc: draft.cc || "",
			bcc: draft.bcc || "",
			showCcBcc: Boolean(draft.cc || draft.bcc),
			subject: draft.subject || "",
			body: draft.body || "",
		};
	}

	if (!original) {
		return {
			...EMPTY_FIELDS,
			to: composeOptions.prefill?.to ?? "",
			subject: composeOptions.prefill?.subject ?? "",
			body: sigBlock ? `<p><br></p>${sigBlock}` : "",
		};
	}

	if (mode === "reply") {
		return {
			...EMPTY_FIELDS,
			to: original.sender,
			subject: getPrefixedSubject(original.subject, "Re"),
			body: `<p><br></p>${sigBlock ? `${sigBlock}<br>` : ""}${buildQuotedReplyBlock(original.date, original.sender, original.body || "")}`,
		};
	}

	if (mode === "reply-all") {
		// None of the mailbox's addresses, its aliases included, is answered (ADR-0036).
		const own = mailboxEmail === undefined ? [] : [mailboxEmail].flat();
		const recipients = buildReplyAllFields(original, own);
		return {
			...EMPTY_FIELDS,
			...recipients,
			subject: getPrefixedSubject(original.subject, "Re"),
			body: `<p><br></p>${sigBlock ? `${sigBlock}<br>` : ""}${buildQuotedReplyBlock(original.date, original.sender, original.body || "")}`,
		};
	}

	if (mode === "forward") {
		return {
			...EMPTY_FIELDS,
			subject: getPrefixedSubject(original.subject, "Fwd"),
			body: buildForwardBody(original, sigBlock),
		};
	}

	return {
		...EMPTY_FIELDS,
		body: sigBlock ? `<p><br></p>${sigBlock}` : "",
	};
}

export type ComposeForm = ReturnType<typeof useComposeForm>;

export function useComposeForm(mailboxId?: string, _folder?: string) {
	const toastManager = useKumoToastManager();
	const router = useRouter();
	const { composeOptions, closePanel, closeCompose } = useUIStore();
	const { data: currentMailbox } = useMailbox(mailboxId);
	const knownAddresses = useKnownAddresses(mailboxId, currentMailbox?.email);
	const sending = useSending(mailboxId);
	const saveDraftMutation = useSaveDraft();
	const deleteEmailMutation = useDeleteEmail();
	const invalidate = useInvalidateEmailData();
	const conversations = useDisplay((state) => state.conversationView);

	const [to, setTo] = useState("");
	const [cc, setCc] = useState("");
	const [bcc, setBcc] = useState("");
	/**
	 * The names the person gave recipients (ADR-0024), by address in lower case. Only a name typed
	 * or chosen from the completion is here: an answer and a forward start with none.
	 */
	const [names, setNames] = useState<RecipientNames>({});
	const [showCcBcc, setShowCcBcc] = useState(false);
	const [subject, setSubject] = useState("");
	const [body, setBody] = useState("");
	/** The address the message is written from: one of the mailbox's (ADR-0036, decision 8). */
	const [from, setFrom] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [isSavingDraft, setIsSavingDraft] = useState(false);
	const [isSending, setIsSending] = useState(false);
	/** Set at the first press of Send, before any wait, so a second press does not send again. */
	const sendingNow = useRef(false);
	/** Whether the person wrote anything since the window opened or the draft was last saved. */
	const [touched, setTouched] = useState(false);
	/** The draft of this window: saving again saves over it, and sending makes it the sent message. */
	const draftId = useRef<string | null>(null);
	/** Gives the draft's id, saving one first when there is none yet. Set below, once saving exists. */
	const ensureDraft = useRef<() => Promise<string | null>>(async () => null);
	/** The files of the message and the pictures of its text: the draft's, kept in every browser. */
	const text = { setBody, touch: () => touch() };
	const draftFiles = useDraftFiles(mailboxId, () => ensureDraft.current(), setError, text);
	/** A save that is on its way, so that sending or discarding waits for it. */
	const pendingSave = useRef<Promise<boolean> | null>(null);
	/** Counts what the person did, so a save does not call something saved that came after it. */
	const version = useRef(0);
	/** When what is written was last saved by itself; shown as "Saved". */
	const [savedAt, setSavedAt] = useState<number | null>(null);
	const isComposing = useUIStore((state) => state.isComposing);
	const lastInitializedOptionsRef = useRef<typeof composeOptions | null>(null);
	const isDraftEdit = !!composeOptions.draftEmail;
	/** The mailbox the message being written belongs to: it is saved there, wherever the page went. */
	const writtenIn = useRef(mailboxId);
	/** The mailbox whose pages are on screen now, read by a note's button pressed later. */
	const shownMailbox = useRef(mailboxId);
	shownMailbox.current = mailboxId;
	/** The same, for drawing: the message is shown only on its own mailbox's pages. */
	const [ownMailbox, setOwnMailbox] = useState(mailboxId);
	/**
	 * Counts the messages this window began. A save that began for one message and ends after the
	 * next began leaves the next alone: it does not give it the first one's draft.
	 */
	const generation = useRef(0);
	/** The count of what the person did when what is written was last saved. */
	const savedVersion = useRef(0);
	/** Whether the message being written is being saved before the next one begins. */
	const keeping = useRef(false);
	/** Asks the window to look again at the message to begin, once the one written is kept. */
	const [kept, setKept] = useState(0);

	const settings = currentMailbox?.settings;
	/** Every address of the mailbox, its own first (ADR-0036); one list while it is the same. */
	const addressKey = (
		currentMailbox?.addresses ?? (currentMailbox ? [currentMailbox.email] : [])
	).join("\n");
	const ownAddresses = useMemo(() => addressKey.split("\n").filter(Boolean), [addressKey]);
	/**
	 * The address the message is written from: the one asked for while it is one of the
	 * mailbox's, its own otherwise. Read again when the mailbox's addresses arrive or change.
	 */
	const chosenFrom = startingFrom(ownAddresses, { draft: from });
	/**
	 * A message that began before the mailbox's settings were read: which signature it starts
	 * with is not known yet, and it is put in when they arrive, unless something was written.
	 */
	const signatureToCome = useRef<"new" | "answer" | null>(null);
	/** The body the message began with, to tell whether a word of it was written since. */
	const startedWith = useRef("");
	const blocks = useMemo<StartingBlocks>(() => {
		const block = (kind: "new" | "answer") => {
			const chosen = startingSignature(settings, kind);
			return chosen === null ? "" : signatureBlock(chosen.html);
		};
		return { new: block("new"), answer: block("answer") };
	}, [settings]);

	// One message is written at a time (#113). When another begins (Compose, its key, an answer, a
	// forward, a draft opened, the window closed), what is written and not yet saved is saved as
	// its draft first, as closing does, and the next one begins only then. If that save fails, the
	// message being written stays open and says why; nothing is thrown away.
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new message is the trigger; the files follow it
	useEffect(() => {
		if (keeping.current) return;
		const previous = lastInitializedOptionsRef.current;
		if (previous === composeOptions) return;
		// The draft being written, opened again from a list: it stays as it is, with every word
		// written since it was last saved.
		const opened = composeOptions.draftEmail?.id;
		if (previous && opened && opened === draftId.current && writtenIn.current === mailboxId) {
			lastInitializedOptionsRef.current = composeOptions;
			return;
		}
		/**
		 * The message written stays: the one asked for does not begin. When the person went to
		 * another mailbox, they are taken back to the message's own.
		 */
		const stay = async (written: ComposeOptions, box: string | undefined) => {
			keeping.current = true;
			if (box && box !== mailboxId) {
				await router.navigate({
					to: "/mailbox/$mailboxId/emails/$folder",
					params: { mailboxId: box, folder: Folders.INBOX },
				});
			}
			keeping.current = false;
			useUIStore.setState({
				composeOptions: written,
				composePlacement: "window",
				isComposing: true,
			});
		};
		// A file still on its way would not reach the draft whole when another message begins: as
		// Send does, the window waits for it and says so. Closing the window (Save and close, or
		// another mailbox) does not wait: the file on its way still reaches the draft, as before.
		if (previous && isComposing && draftFiles.uploading) {
			setError(t("Wait until the files are attached."));
			void stay(previous, writtenIn.current);
			return;
		}
		if (previous && touched) {
			keeping.current = true;
			void keepWritten().then((saved) => {
				keeping.current = false;
				if (!saved) {
					void stay(previous, writtenIn.current);
					return;
				}
				setKept((count) => count + 1);
			});
			return;
		}
		lastInitializedOptionsRef.current = composeOptions;
		generation.current += 1;
		writtenIn.current = mailboxId;
		setOwnMailbox(mailboxId);

		// The person's text style as it is now: a change of it applies to messages begun after it.
		const { textFont: font, textSize: size, textColour: colour } = useDisplay.getState();
		const initialFields = buildInitialComposeFields(composeOptions, ownAddresses, blocks, {
			font,
			size,
			colour,
		});
		signatureToCome.current =
			settings === undefined && !composeOptions.draftEmail ? startingKind(composeOptions) : null;
		startedWith.current = initialFields.body;
		setError(null);
		// A draft that is opened again keeps its id: it is saved over, not replaced (ADR-0011).
		const editing = composeOptions.draftEmail;
		draftId.current = editing?.id ?? null;
		setSavedAt(null);
		setTouched(false);
		draftFiles.reset(editing?.attachments ?? [], editing?.id ?? null);
		setTo(initialFields.to);
		setCc(initialFields.cc);
		setBcc(initialFields.bcc);
		// A draft keeps the names it was saved with; nothing else starts with one.
		setNames(
			editing
				? storedNames(editing.recipient_names, [
						initialFields.to,
						initialFields.cc,
						initialFields.bcc,
					])
				: {},
		);
		setShowCcBcc(initialFields.showCcBcc);
		setSubject(initialFields.subject);
		setBody(initialFields.body);
		// A draft keeps the address it was saved with; an answer starts from the address the
		// answered message came to; while either is one of the mailbox's (`startingFrom`), and the
		// own address otherwise (ADR-0036, decision 8).
		const answers = composeOptions.mode === "reply" || composeOptions.mode === "reply-all";
		setFrom(editing?.sender ?? (answers ? composeOptions.originalEmail?.delivered_to : "") ?? "");

		// A draft opened from a list comes without its files: they are asked for.
		if (mailboxId && editing && editing.attachments === undefined) {
			void api.getEmail(mailboxId, editing.id).then((whole) => {
				if (lastInitializedOptionsRef.current === composeOptions) {
					draftFiles.reset(whole.attachments ?? [], editing.id);
				}
			});
		}
		// A forward carries the files of its message, an answer and a forward the pictures of its text
		// (ADR-0044), copied inside the account; a file that can do harm is left behind and named.
		const original = composeOptions.originalEmail;
		if (original && !editing) draftFiles.carryFrom(original, composeOptions.mode);
	}, [composeOptions, ownAddresses, blocks, mailboxId, kept]);

	// A message belongs to the mailbox it is written in. The session lives above the mailbox's
	// pages, so a message is kept while the person is on a page outside any mailbox (the list of
	// mailboxes, the account); when another mailbox opens, the message is saved in its own and
	// closed, as above, and never shown or sent from the other.
	useEffect(() => {
		if (!isComposing || keeping.current || !mailboxId || !writtenIn.current) return;
		if (mailboxId !== writtenIn.current) closeCompose();
	}, [isComposing, mailboxId, closeCompose]);

	/**
	 * Saves what is written as a draft. `quiet` is the save the window makes by itself while the
	 * person writes: it says nothing, and a failure is simply tried again after the next change.
	 */
	const saveDraft = async (quiet: boolean, aside = false): Promise<boolean> => {
		// The message being written: its mailbox and what it answers, even while the next waits.
		const box = writtenIn.current;
		const writing = lastInitializedOptionsRef.current ?? composeOptions;
		if (!box || isSending) return false;
		// One save at a time: the next one must know the id the last one made.
		await pendingSave.current;
		const saving = version.current;
		const forMessage = generation.current;
		if (!quiet) {
			setIsSavingDraft(true);
			setError(null);
		}
		// Before the mailbox's addresses are read, a draft keeps the address it was saved with.
		const fromToSave = ownAddresses.length > 0 ? chosenFrom : from;
		try {
			const draft = {
				to,
				cc: cc || undefined,
				bcc: bcc || undefined,
				subject,
				body,
				in_reply_to: writing.originalEmail?.id || writing.draftEmail?.in_reply_to || undefined,
				thread_id: writing.originalEmail?.thread_id || writing.draftEmail?.thread_id || undefined,
				recipient_names: namesFor(names, [to, cc, bcc]),
				...(fromToSave ? { from: fromToSave } : {}),
			};
			const save = (id: string | undefined) =>
				saveDraftMutation.mutateAsync({ mailboxId: box, draft, id });
			// A draft that is gone (sent or discarded elsewhere) is written again as a new one.
			const saved = await save(draftId.current ?? undefined).catch((caught) => {
				if (draftId.current === null || !(caught instanceof ApiError) || caught.status !== 404) {
					throw caught;
				}
				return save(undefined);
			});
			// A save that ends after the next message began belongs to the one before.
			if (generation.current !== forMessage) return true;
			draftId.current = saved.id;
			savedVersion.current = saving;
			// Only what was there when the save began is saved.
			if (version.current === saving) setTouched(false);
			setSavedAt(Date.now());
			if (aside) offerOpen(box, saved.id, writing);
			else if (!quiet) toastManager.add({ title: t("Draft saved") });
			return true;
		} catch (err: unknown) {
			if (quiet) return false;
			const message = refusalWords(err, t("Failed to save draft."));
			setError(message);
			toastManager.add({ title: message, variant: "error" });
			return false;
		} finally {
			if (!quiet) setIsSavingDraft(false);
		}
	};
	const saveOnce = (quiet: boolean, aside = false): Promise<boolean> => {
		const save = saveDraft(quiet, aside).finally(() => {
			if (pendingSave.current === save) pendingSave.current = null;
		});
		pendingSave.current = save;
		return save;
	};
	const handleSaveDraft = () => saveOnce(false);
	/**
	 * The note of a message put aside for another (ADR-0038, decision 3): it says "Draft saved",
	 * as closing does, and offers Open, which brings the draft back by the rule every message
	 * begins by: the one then being written is saved first. Only on a page of the draft's own
	 * mailbox: after a move to another, Open opens nothing there.
	 */
	const offerOpen = (box: string, id: string, writing: ComposeOptions) => {
		const toast: string = toastManager.add({
			title: t("Draft saved"),
			actions: [
				{
					children: t("Open"),
					variant: "ghost",
					onClick: () => {
						toastManager.close(toast);
						void openAside(box, id, writing);
					},
				},
			],
		});
	};
	/**
	 * Whether the page on screen shows the mailbox `box`. Asked of the page's address when Open is
	 * pressed, and compared as addresses: the same mailbox may be named `inbox%40example.com` by one
	 * part and `inbox@example.com` by another, and in another case. Open must not depend on which
	 * form each part holds, nor do nothing without a word when they differ.
	 */
	const showsMailbox = (box: string) =>
		sameMailbox(mailboxOfPath(router.state.location.pathname) ?? shownMailbox.current, box);
	const openAside = async (box: string, id: string, writing: ComposeOptions) => {
		if (!showsMailbox(box)) {
			// Another mailbox's page: nothing of this one opens here (ADR-0038, B4), and it is said.
			toastManager.add({ title: t("This draft is in another mailbox. Open it from there.") });
			return;
		}
		let draft: Email;
		try {
			draft = await api.getEmail(box, id);
		} catch (err: unknown) {
			toastManager.add({
				title: refusalWords(err, t("The draft could not be opened.")),
				variant: "error",
			});
			return;
		}
		if (!showsMailbox(box)) return;
		if (draft.folder_id !== Folders.DRAFT) {
			toastManager.add({ title: t("This draft is no longer in Drafts."), variant: "error" });
			return;
		}
		// What it answers stays what it answered; the draft brings its own words and files.
		useUIStore.getState().startCompose({ ...writing, draftEmail: draft });
	};
	/**
	 * Saves what is written before the next message begins: after a save on its way, and only
	 * when something was written since the last one. Says "Draft saved", as closing does, and
	 * offers Open (ADR-0038).
	 */
	const keepWritten = async (): Promise<boolean> => {
		await pendingSave.current;
		if (savedVersion.current === version.current && draftId.current !== null) {
			setTouched(false);
			return true;
		}
		return saveOnce(false, true);
	};
	ensureDraft.current = async () => {
		await pendingSave.current;
		if (draftId.current === null) await saveOnce(true);
		return draftId.current;
	};

	// What is written is saved by itself a moment after the person stops writing, so a closed
	// tab or a lost connection costs a few words at most.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the fields are the trigger; the save reads them when it runs
	useEffect(() => {
		if (!isComposing || !touched || isSending) return;
		const timer = setTimeout(() => void saveOnce(true), AUTOSAVE_AFTER_MS);
		return () => clearTimeout(timer);
	}, [isComposing, touched, isSending, to, cc, bcc, names, subject, body]);

	/** Closing keeps what was written: it is saved as a draft first, and stays open if that fails. */
	const saveAndClose = async () => {
		if (isSending) return;
		if (touched) {
			if (!(await handleSaveDraft())) return;
		} else {
			// Already saved while it was written: wait for a save on its way, and say it is kept.
			await pendingSave.current;
			if (draftId.current) toastManager.add({ title: t("Draft saved") });
		}
		closeCompose();
	};

	/** Discarding throws away what this window wrote, including a draft it saved itself. */
	const discard = () => {
		if (isSending) return;
		// A save on its way would bring the draft back: it is waited for, then the draft goes.
		const waited = pendingSave.current;
		void Promise.resolve(waited).then(() => {
			// The message's own mailbox, whatever page is shown when the save ends.
			const box = writtenIn.current;
			if (box && draftId.current) {
				deleteEmailMutation.mutate({ mailboxId: box, id: draftId.current });
			}
		});
		setTouched(false);
		closeCompose();
	};

	/** The person changed something: what is written is no longer what was saved. */
	const touch = () => {
		version.current += 1;
		setTouched(true);
	};

	/** The person gave a recipient a name, or took it off with `null`. */
	const nameRecipient = (address: string, name: string | null) => {
		const key = address.toLowerCase();
		setNames((before) => {
			const { [key]: _old, ...rest } = before;
			return name === null ? rest : { ...rest, [key]: name };
		});
		touch();
	};

	/**
	 * Puts the mailbox's signature `id` into the message in place of the one it has, or takes the
	 * one it has out for `null` (ADR-0022, decisions 7 and 8). The rest of the message stays.
	 */
	// The mailbox's settings arrived after the message began: its signature is put in now, as if
	// it had been there from the start, unless the body was written in since.
	useEffect(() => {
		const kind = signatureToCome.current;
		if (kind === null || settings === undefined) return;
		signatureToCome.current = null;
		const chosen = startingSignature(settings, kind);
		if (chosen === null) return;
		setBody((written) =>
			sameWords(written, startedWith.current)
				? withSignature(written, chosen.html, t("Forwarded message:"))
				: written,
		);
	}, [settings]);

	const chooseSignature = (id: string | null) => {
		const chosen = settings?.signatures?.find((one) => one.id === id) ?? null;
		setBody((written) => withSignature(written, chosen?.html ?? null, t("Forwarded message:")));
		touch();
	};

	/**
	 * Sends the message: the mailbox takes it, and it leaves after the undo window, or at
	 * `sendAt` when the person chose a time (ADR-0016). The notes that follow, Undo and what
	 * became of the message, are `useSending`'s. With `archive`, an answer also files the
	 * conversation it answers in Archive, and goes back to the list.
	 */
	const handleSend = async (
		e: Pick<FormEvent, "preventDefault">,
		onClose: () => void,
		archive = false,
		sendAt?: string,
	) => {
		e.preventDefault();
		if (isSending || sendingNow.current) return;
		// Sending from the first press: the waits below can be long, and Send must not look idle.
		sendingNow.current = true;
		setIsSending(true);
		try {
			await sendOnce(onClose, archive, sendAt);
		} finally {
			sendingNow.current = false;
			setIsSending(false);
		}
	};

	const sendOnce = async (onClose: () => void, archive: boolean, sendAt?: string) => {
		setError(null);
		if (!currentMailbox || !mailboxId) {
			setError(t("No mailbox selected."));
			return;
		}
		// A message is sent only from the mailbox it was written in. The window is not drawn on
		// another's pages, so this does not happen; if it did, nothing would leave.
		if (writtenIn.current !== mailboxId) return;
		const toRecipients = splitEmailList(to);
		if (toRecipients.length === 0) {
			setError(t("Add at least one recipient."));
			return;
		}
		const ccRecipients = splitEmailList(cc);
		const bccRecipients = splitEmailList(bcc);
		if (toRecipients.length + ccRecipients.length + bccRecipients.length > MAX_RECIPIENTS) {
			setError(t("A message can go to {count} recipients at most.", { count: MAX_RECIPIENTS }));
			return;
		}
		// The address chosen, while it is still one of the mailbox's; the Worker checks it again.
		const address = isAddressOf(ownAddresses, chosenFrom) ? chosenFrom : currentMailbox.email;
		const fromName = currentMailbox.settings?.fromName || currentMailbox.name;
		const sender = fromName && fromName !== address ? { email: address, name: fromName } : address;
		if (draftFiles.uploading) {
			setError(t("Wait until the files are attached."));
			return;
		}
		// A draft saved a moment ago must be known before the message goes: the message is sent
		// from its draft, whose files are its files and whose row becomes the sent message. A file
		// taken away while it travelled must have left that draft too (#43).
		await pendingSave.current;
		const emailData = {
			...(draftId.current ? { draft_id: draftId.current } : {}),
			to: toEmailListValue(toRecipients),
			cc: toEmailListValue(ccRecipients),
			bcc: toEmailListValue(bccRecipients),
			from: sender,
			subject,
			html: body,
			text: htmlToPlainText(body),
			// Beside the recipients: the names of the addresses that are still on the message.
			recipient_names: namesFor(names, [toRecipients, ccRecipients, bccRecipients]),
		};
		const mode = composeOptions.mode;
		const originalId = composeOptions.originalEmail?.id || composeOptions.draftEmail?.in_reply_to;
		const route: SendRoute =
			(mode === "reply" || mode === "reply-all") && originalId
				? { kind: "reply", emailId: originalId }
				: mode === "forward" && originalId
					? { kind: "forward", emailId: originalId }
					: { kind: "new" };
		try {
			await draftFiles.settled();
			await sending.send({
				route,
				email: emailData,
				sendAt,
				compose: { mode, originalEmail: composeOptions.originalEmail },
				said: archive ? t("Message sent and conversation archived") : undefined,
			});
			// What was written is the mailbox's now: closing must not save it as a draft again.
			setTouched(false);
			const answered = composeOptions.originalEmail;
			if (archive && answered && answered.folder_id === Folders.INBOX) {
				// The answered conversation goes whole, as a line of a list does (ADR-0014).
				void api
					.actOnLines(mailboxId, {
						ids: [answered.id],
						unit: conversations ? "conversation" : "message",
						change: { move: "archive" },
					})
					.finally(() => invalidate(mailboxId));
				closePanel();
			}
			onClose();
		} catch (err: unknown) {
			const message = refusalWords(err, t("Failed to send email."));
			setError(message);
			toastManager.add({ title: message, variant: "error" });
		}
	};

	return {
		to,
		setTo,
		cc,
		setCc,
		bcc,
		setBcc,
		names,
		nameRecipient,
		showCcBcc,
		setShowCcBcc,
		subject,
		setSubject,
		body,
		setBody,
		/** The address the message is written from, and the mailbox's addresses to choose among. */
		from: chosenFrom,
		chooseFrom: (address: string) => {
			setFrom(address);
			touch();
		},
		addresses: ownAddresses,
		error,
		setError,
		isSavingDraft,
		isSending,
		handleSaveDraft,
		handleSend,
		knownAddresses,
		files: draftFiles.files,
		pictures: draftFiles.pictures,
		leftBehind: draftFiles.leftBehind,
		uploading: draftFiles.uploading,
		addFiles: (added: Iterable<File>) => void draftFiles.addFiles(added),
		removeFile: (file: DraftFile) => void draftFiles.removeFile(file),
		/** Carries a file that can do harm after all: the person said so. */
		carryAnyway: (left: LeftBehind) => {
			const original = composeOptions.originalEmail;
			const file = original?.attachments?.find((one) => one.id === left.id);
			if (original && file) void draftFiles.carry(original.id, [file], true);
		},
		saveAndClose,
		discard,
		touch,
		/** The mailbox's signatures, to choose from while writing. */
		signatures: settings?.signatures ?? [],
		chooseSignature,
		/** Whether what is written is saved as it stands. */
		isSaved: savedAt !== null && !touched,
		/** Why the draft being edited was not sent when it was sent before, if it was not. */
		notSent:
			composeOptions.draftEmail?.submission?.state === "failed"
				? (composeOptions.draftEmail.submission.error ?? "")
				: undefined,
		mode: composeOptions.mode,
		/** Whether the page shows the mailbox the message is written in: only there is it drawn. */
		belongsHere: ownMailbox === mailboxId && writtenIn.current === mailboxId,
		isDraftEdit,
		closeCompose,
		closePanel,
	};
}
