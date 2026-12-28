// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Input } from "@cloudflare/kumo";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useFreshProof } from "~/components/FreshProof";
import { message, Problem } from "~/components/security/parts";
import { dateLanguage, t } from "~/i18n";
import { authClient, passkeysSupported, unwrap } from "~/lib/auth-client";
import { sessionChanged, sessionKeys } from "~/lib/session";

const PASSKEYS = ["security", "passkeys"] as const;

interface PasskeyRow {
	id: string;
	name?: string | null;
	createdAt?: string | Date | null;
}

/** The person's passkeys: adding one and removing one, each with fresh proof. */
export default function Passkeys() {
	const queryClient = useQueryClient();
	const withFreshProof = useFreshProof();
	const { data: passkeys = [] } = useQuery({
		queryKey: PASSKEYS,
		queryFn: async () => unwrap(await authClient.passkey.listUserPasskeys()) as PasskeyRow[],
	});
	const [name, setName] = useState("");
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	async function change(what: string, fallback: string, action: () => Promise<unknown>) {
		setBusy(what);
		setError(null);
		try {
			await withFreshProof(action);
			await queryClient.invalidateQueries({ queryKey: PASSKEYS });
			await sessionChanged(queryClient, sessionKeys.me);
		} catch (caught) {
			setError(message(caught, fallback));
		} finally {
			setBusy(null);
		}
	}

	function add(event: FormEvent) {
		event.preventDefault();
		void change("add", t("The passkey could not be added."), async () => {
			unwrap(await authClient.passkey.addPasskey({ name: name.trim() || t("Passkey") }));
			setName("");
		});
	}

	return (
		<>
			{passkeys.length > 0 && (
				<ul className="rounded-lg border border-kumo-line divide-y divide-kumo-line">
					{passkeys.map((passkey) => (
						<li key={passkey.id} className="flex items-center gap-3 px-3 py-2">
							<span className="min-w-0 flex-1 truncate text-sm text-kumo-default">
								{passkey.name || t("Passkey")}
							</span>
							{passkey.createdAt && (
								<span className="text-xs text-kumo-subtle">
									{t("Added {date}", {
										date: new Date(passkey.createdAt).toLocaleDateString(dateLanguage(), {
											dateStyle: "medium",
										}),
									})}
								</span>
							)}
							<Button
								variant="ghost"
								size="sm"
								loading={busy === passkey.id}
								onClick={() =>
									change(passkey.id, t("The passkey could not be removed."), async () => {
										unwrap(await authClient.passkey.deletePasskey({ id: passkey.id }));
									})
								}
							>
								{t("Remove")}
							</Button>
						</li>
					))}
				</ul>
			)}
			{passkeysSupported() ? (
				<form onSubmit={add} className="flex flex-wrap items-end gap-2">
					<div className="flex-1 min-w-48">
						<Input
							label={t("Name for a new passkey")}
							className="w-full"
							id="passkey-name"
							size="sm"
							placeholder={t("For example: laptop")}
							maxLength={60}
							value={name}
							onChange={(e) => setName(e.target.value)}
						/>
					</div>
					<Button type="submit" variant="secondary" size="sm" loading={busy === "add"}>
						{t("Add a passkey")}
					</Button>
				</form>
			) : (
				<p className="text-sm text-kumo-subtle">{t("This browser cannot use passkeys.")}</p>
			)}
			<Problem text={error} />
		</>
	);
}
