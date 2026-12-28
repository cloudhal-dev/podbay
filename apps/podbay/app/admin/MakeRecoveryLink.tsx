// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { LayerDialog } from "@cloudflare/kumo";
import { refusalWords } from "@podbay/client/requests";
import { useState } from "react";
import { useFreshProof } from "~/components/FreshProof";
import { t } from "~/i18n";
import { issueRecovery, type Person, type RecoveryLink } from "~/lib/session";
import LinkOnce from "./LinkOnce";
import { moment } from "./words";

/**
 * The way back in for a person who cannot sign in any more: a recovery link, made here and
 * passed on by a channel the two already trust. It is shown once, as an invitation's is.
 */
export default function MakeRecoveryLink({
	open,
	onOpenChange,
	person,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	person: Person;
}) {
	const withFreshProof = useFreshProof();
	const [issued, setIssued] = useState<RecoveryLink | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function make() {
		setBusy(true);
		setError(null);
		try {
			setIssued(await withFreshProof(() => issueRecovery(person.id)));
		} catch (caught) {
			setError(refusalWords(caught, t("The recovery link could not be created.")));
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
				<LayerDialog.Title>
					{t("A recovery link for {email}", { email: person.email })}
				</LayerDialog.Title>
				<LayerDialog.Body>
					{issued ? (
						<LinkOnce
							words={t(
								"Give this link to {email} yourself, by a channel you trust. It works once, until {date}, and is shown only now. Using it ends their sessions and removes their authenticator app, passkeys and keys.",
								{ email: issued.email, date: moment(issued.expiresAt) },
							)}
							link={issued.link}
							copy={t("Copy the recovery link")}
						/>
					) : (
						<>
							<p className="m-0 text-sm text-kumo-strong">
								{t(
									"A recovery link lets a person who cannot sign in choose a new password. Make one only when you are sure who is asking.",
								)}
							</p>
							{error && (
								<p role="alert" className="m-0 mt-3 text-sm text-kumo-danger">
									{error}
								</p>
							)}
						</>
					)}
				</LayerDialog.Body>
				{!issued && (
					<LayerDialog.Actions dismissLabel={t("Cancel")}>
						<LayerDialog.Action loading={busy} onClick={() => void make()}>
							{t("Create the link")}
						</LayerDialog.Action>
					</LayerDialog.Actions>
				)}
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
