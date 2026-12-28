// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Input, LayerDialog, Select } from "@cloudflare/kumo";
import { refusalWords } from "@podbay/client/requests";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useFreshProof } from "~/components/FreshProof";
import { t } from "~/i18n";
import { type CreatedInvitation, type Invitation, invite, useMe } from "~/lib/session";
import LinkOnce from "./LinkOnce";

/** The query of the instance's invitations; inviting a person reads it again. */
export const INVITATIONS = ["invitations"] as const;

/** Whom the form starts with, when an invitation that ran out is made again. */
export type Invited = Pick<Invitation, "email" | "role">;

/**
 * Invite a person. The result is a link to pass on by any channel: Podbay does not have to be
 * able to send mail for this. The link is shown once and is not stored, so nothing but the
 * dialog's own buttons and Escape closes it, and nothing at all while the Worker is asked.
 */
export default function InvitePerson({
	open,
	onOpenChange,
	invited,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	invited?: Invited;
}) {
	const { data: me } = useMe();
	const canInviteAdmin = me?.role === "owner";
	const [email, setEmail] = useState(invited?.email ?? "");
	const [role, setRole] = useState(canInviteAdmin ? (invited?.role ?? "member") : "member");
	const [created, setCreated] = useState<CreatedInvitation | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const withFreshProof = useFreshProof();
	const queryClient = useQueryClient();

	async function submit(event: FormEvent) {
		event.preventDefault();
		setBusy(true);
		setError(null);
		try {
			setCreated(await withFreshProof(() => invite(email.trim(), role)));
			// The list of invitations shows the new one waiting.
			void queryClient.invalidateQueries({ queryKey: INVITATIONS });
			setEmail("");
		} catch (caught) {
			setError(refusalWords(caught, t("The invitation could not be created.")));
		} finally {
			setBusy(false);
		}
	}

	return (
		<LayerDialog.Root
			open={open}
			onOpenChange={onOpenChange}
			dismissDisabled={busy}
			disablePointerDismissal
		>
			<LayerDialog.Content>
				<LayerDialog.Title>{t("Invite a person")}</LayerDialog.Title>
				<LayerDialog.Description>
					{t(
						"They get an account on this instance. They see no mailbox until a mailbox owner adds them.",
					)}
				</LayerDialog.Description>
				<LayerDialog.Body>
					{created ? (
						<LinkOnce
							words={t("Send this link to {email}. It works once and is shown only now.", {
								email: created.email,
							})}
							link={created.link}
							copy={t("Copy the invitation link")}
						/>
					) : (
						<form id="invite-person" onSubmit={submit} className="space-y-4">
							<Input
								label={t("Email")}
								className="w-full"
								id="invite-email"
								type="email"
								value={email}
								onChange={(e) => setEmail(e.target.value)}
								required
							/>
							{canInviteAdmin && (
								<Select
									label={t("Role")}
									className="w-full"
									value={role}
									onValueChange={(next) => setRole(next === "admin" ? "admin" : "member")}
									items={[
										{ label: t("Member"), value: "member" },
										{ label: t("Administrator"), value: "admin" },
									]}
								/>
							)}
							{error && (
								<p role="alert" className="m-0 text-sm text-kumo-danger">
									{error}
								</p>
							)}
						</form>
					)}
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={created ? t("Done") : t("Cancel")}>
					{created ? (
						<LayerDialog.Action onClick={() => setCreated(null)}>
							{t("Invite another person")}
						</LayerDialog.Action>
					) : (
						<LayerDialog.Action type="submit" form="invite-person" loading={busy}>
							{t("Create invitation")}
						</LayerDialog.Action>
					)}
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
