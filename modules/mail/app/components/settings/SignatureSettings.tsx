// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Input, Select, useKumoToastManager } from "@cloudflare/kumo";
import { useConfirm } from "@podbay/ui/confirm";
import { useEffect, useState } from "react";
import {
	charactersOf,
	NO_SIGNATURE_FOR,
	SIGNATURE_LIMITS,
	type Signature,
	type SignatureFor,
} from "../../../shared/index";
import { t } from "../../i18n/index";
import {
	choosingDefaults,
	deletingSignature,
	savingSignature,
	signatureName,
} from "../../lib/signatures";
import { useUpdateMailbox } from "../../queries/mailboxes";
import { refusalWords } from "../../services/api";
import type { Mailbox, MailboxSettings } from "../../types/index";
import RichTextEditor from "../LazyRichTextEditor";

/** What a Select of the defaults says for "no signature": an id is never this word. */
const NONE = "none";

/**
 * A mailbox's signatures (ADR-0022): a list with a name and a body for each, and the one a new
 * message and an answer start with. They belong to the mailbox; an owner changes them, and
 * everyone who writes from it chooses among them while writing.
 */
export default function SignatureSettings({ mailbox }: { mailbox: Mailbox }) {
	const isOwner = mailbox.role === "owner";
	const signatures = mailbox.settings?.signatures ?? [];
	const [adding, setAdding] = useState(false);

	return (
		<div>
			<p className="m-0 border-b border-kumo-line pb-4 text-xs text-kumo-subtle">
				{t(
					"Signatures belong to the mailbox: everyone who writes from it chooses among the same ones, and a message already written keeps what it has.",
				)}
			</p>
			{signatures.length === 0 && !adding && (
				<p className="m-0 border-b border-kumo-line py-4 text-sm text-kumo-subtle">
					{t("This mailbox has no signatures yet.")}
				</p>
			)}
			{signatures.map((signature) => (
				<SignatureForm
					key={signature.id}
					mailbox={mailbox}
					signature={signature}
					isOwner={isOwner}
				/>
			))}
			{adding && (
				<SignatureForm
					mailbox={mailbox}
					signature={null}
					isOwner={isOwner}
					onDone={() => setAdding(false)}
				/>
			)}
			{isOwner && !adding && signatures.length < SIGNATURE_LIMITS.count && (
				<div className="border-b border-kumo-line py-4">
					<Button variant="secondary" onClick={() => setAdding(true)}>
						{t("Add a signature")}
					</Button>
				</div>
			)}
			<Defaults mailbox={mailbox} isOwner={isOwner} />
			{!isOwner && (
				<p className="m-0 pt-4 text-xs text-kumo-subtle">
					{t("An owner of this mailbox can change it.")}
				</p>
			)}
		</div>
	);
}

/** One signature: its name and its body, saved with its own button. `null` is one being added. */
function SignatureForm({
	mailbox,
	signature,
	isOwner,
	onDone,
}: {
	mailbox: Mailbox;
	signature: Signature | null;
	isOwner: boolean;
	onDone?: () => void;
}) {
	const toasts = useKumoToastManager();
	const confirm = useConfirm();
	const updateMailbox = useUpdateMailbox();
	const [name, setName] = useState(signature?.name ?? "");
	const [html, setHtml] = useState(signature?.html ?? "");

	// Filled once for each signature: a save elsewhere never writes over what is being typed.
	// biome-ignore lint/correctness/useExhaustiveDependencies: filled when another signature is shown, and only then
	useEffect(() => {
		setName(signature?.name ?? "");
		setHtml(signature?.html ?? "");
	}, [signature?.id]);

	async function change(made: (settings: MailboxSettings) => MailboxSettings, done: string) {
		try {
			await updateMailbox.mutateAsync({ mailboxId: mailbox.id, change: made });
			toasts.add({ title: done });
			onDone?.();
		} catch (caught) {
			toasts.add({
				title: refusalWords(caught, t("The signature could not be saved")),
				variant: "error",
			});
		}
	}

	async function save() {
		if (charactersOf(html) > SIGNATURE_LIMITS.html) {
			toasts.add({ title: t("This signature is too long to save."), variant: "error" });
			return;
		}
		const written = { name: name.trim(), html };
		await change(
			(settings) => savingSignature(settings, signature?.id ?? null, written),
			t("Signature saved"),
		);
	}

	async function remove() {
		if (signature === null) {
			onDone?.();
			return;
		}
		const sure = await confirm({
			title: t("Delete this signature?"),
			body: t("Messages already written keep it. New ones can no longer choose it."),
			action: t("Delete signature"),
			destructive: true,
		});
		if (!sure) return;
		await change((settings) => deletingSignature(settings, signature.id), t("Signature deleted"));
	}

	return (
		<fieldset
			disabled={!isOwner}
			aria-label={signature === null ? t("New signature") : signatureName(signature)}
			className="m-0 space-y-3 border-0 border-b border-kumo-line p-0 py-4"
		>
			<Input
				label={t("Name")}
				className="w-full max-w-md"
				value={name}
				maxLength={SIGNATURE_LIMITS.name}
				placeholder={signatureName({ name: "" })}
				disabled={!isOwner}
				onChange={(event) => setName(event.target.value)}
			/>
			<div className="h-64">
				<RichTextEditor value={html} onChange={setHtml} focusOnLoad={false} />
			</div>
			{isOwner && (
				<div className="flex gap-2">
					<Button variant="primary" loading={updateMailbox.isPending} onClick={save}>
						{t("Save signature")}
					</Button>
					<Button variant="secondary" onClick={remove}>
						{signature === null ? t("Cancel") : t("Delete signature")}
					</Button>
				</div>
			)}
		</fieldset>
	);
}

/** The signature a new message starts with, and the one an answer starts with. */
function Defaults({ mailbox, isOwner }: { mailbox: Mailbox; isOwner: boolean }) {
	const toasts = useKumoToastManager();
	const updateMailbox = useUpdateMailbox();
	const signatures = mailbox.settings?.signatures ?? [];
	const stored = mailbox.settings?.signatureFor ?? NO_SIGNATURE_FOR;
	const [chosen, setChosen] = useState<SignatureFor>(stored);

	// Shown again when the stored defaults change: a signature deleted takes its default with it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: follows what is stored, and only that
	useEffect(() => {
		setChosen(stored);
	}, [mailbox.id, stored.new, stored.answer]);

	const items: Record<string, string> = { [NONE]: t("None") };
	for (const signature of signatures) items[signature.id] = signatureName(signature);
	const of = (id: string | null) => (id !== null && id in items ? id : NONE);
	const id = (value: unknown) => (typeof value === "string" && value !== NONE ? value : null);

	async function save() {
		try {
			await updateMailbox.mutateAsync({
				mailboxId: mailbox.id,
				change: (settings) => choosingDefaults(settings, chosen),
			});
			toasts.add({ title: t("Defaults saved") });
		} catch (caught) {
			toasts.add({
				title: refusalWords(caught, t("The defaults could not be saved")),
				variant: "error",
			});
		}
	}

	return (
		<fieldset
			disabled={!isOwner}
			aria-label={t("Signature to start with")}
			className="m-0 space-y-3 border-0 p-0 pt-4"
		>
			<div className="grid max-w-md gap-3 sm:grid-cols-2">
				<Select
					label={t("For new messages")}
					className="w-full"
					value={of(chosen.new)}
					disabled={!isOwner}
					onValueChange={(value) => setChosen({ ...chosen, new: id(value) })}
					items={items}
				/>
				<Select
					label={t("For replies and forwards")}
					className="w-full"
					value={of(chosen.answer)}
					disabled={!isOwner}
					onValueChange={(value) => setChosen({ ...chosen, answer: id(value) })}
					items={items}
				/>
			</div>
			{isOwner && (
				<Button variant="primary" loading={updateMailbox.isPending} onClick={save}>
					{t("Save defaults")}
				</Button>
			)}
		</fieldset>
	);
}
