// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge, Button, Input } from "@cloudflare/kumo";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useConfirm } from "~/components/Confirm";
import { useFreshProof } from "~/components/FreshProof";
import { message, Problem, Section } from "~/components/security/parts";
import { t } from "~/i18n";
import { reasonWords } from "~/lib/sending-words";
import {
	giveRecoveryAddress,
	proveRecoveryAddress,
	type Recovery,
	removeRecoveryAddress,
	sessionChanged,
	sessionKeys,
} from "~/lib/session";

/** How many digits the code mailed to a recovery address has. */
const CODE_DIGITS = 8;

/**
 * A recovery address outside Podbay (ADR-0042): given with fresh proof, proved with the code
 * mailed to it, and then the place a link to choose a new password is mailed to. The Worker
 * decides everything; this shows where it stands.
 */
export default function RecoveryAddress({ recovery }: { recovery: Recovery }) {
	const queryClient = useQueryClient();
	const withFreshProof = useFreshProof();
	const confirm = useConfirm();
	const [address, setAddress] = useState("");
	const [code, setCode] = useState("");
	const [changing, setChanging] = useState(false);
	const [busy, setBusy] = useState<"give" | "prove" | "again" | "remove" | null>(null);
	const [error, setError] = useState<string | null>(null);
	/** Why the code could not be mailed, in the app's words, with what can be done about it. */
	const [notMailed, setNotMailed] = useState<string | null>(null);
	const refresh = () => sessionChanged(queryClient, sessionKeys.me);

	async function give(to: string, kind: "give" | "again") {
		setBusy(kind);
		setError(null);
		setNotMailed(null);
		try {
			const given = await withFreshProof(() => giveRecoveryAddress(to));
			if (!given.mailed) {
				setNotMailed(
					given.reason === "E_RECIPIENT_PLAN_RESTRICTED"
						? t(
								"The code could not be mailed to this address. On Cloudflare's free plan, the person who runs this instance must first add it as a verified destination address in the Cloudflare dashboard.",
							)
						: t("The code could not be mailed: {reason}", { reason: reasonWords(given.reason) }),
				);
			}
			setAddress("");
			setChanging(false);
			await refresh();
		} catch (caught) {
			setError(message(caught, t("The recovery address could not be saved.")));
		} finally {
			setBusy(null);
		}
	}

	async function prove(event: FormEvent) {
		event.preventDefault();
		setBusy("prove");
		setError(null);
		try {
			await proveRecoveryAddress(code.replace(/[\s-]/g, ""));
			setCode("");
			setNotMailed(null);
			await refresh();
		} catch (caught) {
			setError(message(caught, t("That code is not right. Try again.")));
		} finally {
			setBusy(null);
		}
	}

	async function remove() {
		const yes = await confirm({
			title: t("Remove the recovery address?"),
			body: t(
				"No link to choose a new password can be mailed to you any more. You can give an address again.",
			),
			action: t("Remove"),
			destructive: true,
		});
		if (!yes) return;
		setBusy("remove");
		setError(null);
		try {
			await withFreshProof(() => removeRecoveryAddress());
			await refresh();
		} catch (caught) {
			setError(message(caught, t("The recovery address could not be removed.")));
		} finally {
			setBusy(null);
		}
	}

	const form = (
		<form
			className="flex flex-wrap items-end gap-2"
			onSubmit={(event) => {
				event.preventDefault();
				void give(address.trim(), "give");
			}}
		>
			<div className="flex-1 min-w-48">
				<Input
					label={t("An address outside Podbay")}
					className="w-full"
					type="email"
					size="sm"
					autoComplete="email"
					value={address}
					onChange={(e) => setAddress(e.target.value)}
					required
				/>
			</div>
			<Button type="submit" variant="secondary" size="sm" loading={busy === "give"}>
				{t("Mail a code")}
			</Button>
			{changing && (
				<Button type="button" variant="ghost" size="sm" onClick={() => setChanging(false)}>
					{t("Cancel")}
				</Button>
			)}
		</form>
	);

	return (
		<Section
			title={t("Recovery address")}
			about={t(
				"An address outside Podbay, at another provider. If you forget your password, a link to choose a new one is mailed there. It does not replace your second step.",
			)}
		>
			{recovery.address === null || changing ? (
				form
			) : (
				<>
					<div className="flex flex-wrap items-center gap-2">
						<span className="min-w-0 break-all text-sm text-kumo-default">{recovery.address}</span>
						{recovery.proven && !recovery.unreachable && (
							<Badge variant="secondary">{t("Proved")}</Badge>
						)}
						<Button variant="ghost" size="sm" onClick={() => setChanging(true)}>
							{t("Change")}
						</Button>
						<Button variant="ghost" size="sm" loading={busy === "remove"} onClick={remove}>
							{t("Remove")}
						</Button>
					</div>
					{recovery.unreachable && (
						<p role="status" className="text-sm text-kumo-danger">
							{t(
								"Mail to this address was refused. Prove it again, or give another address: until then no link can reach you.",
							)}
						</p>
					)}
					{(!recovery.proven || recovery.unreachable) && (
						<>
							{!recovery.unreachable && (
								<p className="text-sm text-kumo-subtle">
									{t(
										"Not proved yet. Type the code that was mailed to this address; it works for 15 minutes.",
									)}
								</p>
							)}
							{!recovery.unreachable && (
								<form onSubmit={prove} className="flex flex-wrap items-end gap-2">
									<div className="flex-1 min-w-40">
										<Input
											label={t("Code from the mail")}
											className="w-full"
											size="sm"
											inputMode="numeric"
											autoComplete="one-time-code"
											maxLength={CODE_DIGITS + 4}
											value={code}
											onChange={(e) => setCode(e.target.value)}
											required
										/>
									</div>
									<Button type="submit" variant="primary" size="sm" loading={busy === "prove"}>
										{t("Prove")}
									</Button>
								</form>
							)}
							<Button
								variant="ghost"
								size="sm"
								loading={busy === "again"}
								onClick={() => give(recovery.address ?? "", "again")}
							>
								{t("Mail a new code")}
							</Button>
						</>
					)}
				</>
			)}
			{notMailed !== null && (
				<p role="alert" className="text-sm text-kumo-danger">
					{notMailed}
				</p>
			)}
			<Problem text={error} />
		</Section>
	);
}
