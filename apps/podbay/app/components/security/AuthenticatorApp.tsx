// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Input } from "@cloudflare/kumo";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useFreshProof } from "~/components/FreshProof";
import QrCode from "~/components/QrCode";
import PasswordForm from "~/components/security/PasswordForm";
import { message, Problem } from "~/components/security/parts";
import { CodesOnce } from "~/components/security/RecoveryCodes";
import { t } from "~/i18n";
import { authClient, unwrap } from "~/lib/auth-client";
import { sessionChanged, sessionKeys } from "~/lib/session";

/**
 * The authenticator app: setting it up with the password, a QR code and a first code, which ends
 * with the recovery codes shown once; and turning it off, for who may.
 */
export default function AuthenticatorApp({
	enabled,
	required,
}: {
	enabled: boolean;
	required: boolean;
}) {
	const queryClient = useQueryClient();
	const withFreshProof = useFreshProof();
	const [setup, setSetup] = useState<{ uri: string; codes: string[] } | null>(null);
	const [codes, setCodes] = useState<string[] | null>(null);
	const [mode, setMode] = useState<"idle" | "off">("idle");
	const [code, setCode] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function change(fallback: string, action: () => Promise<void>) {
		setBusy(true);
		setError(null);
		try {
			await withFreshProof(action);
		} catch (caught) {
			setError(message(caught, fallback));
		} finally {
			setBusy(false);
		}
	}
	const refresh = () => sessionChanged(queryClient, sessionKeys.me);

	if (codes) {
		return (
			<CodesOnce
				codes={codes}
				onDone={() => {
					setCodes(null);
					setMode("idle");
				}}
			/>
		);
	}

	if (setup) {
		const secret = new URL(setup.uri).searchParams.get("secret") ?? "";
		return (
			<div className="space-y-3">
				<p className="text-sm text-kumo-default">
					{t("Scan this with your authenticator app, then enter the code it shows.")}
				</p>
				<QrCode text={setup.uri} label={t("QR code for your authenticator app")} />
				<p className="text-xs text-kumo-subtle break-all">
					{t("Or enter this key by hand:")} <code className="text-kumo-default">{secret}</code>
				</p>
				<form
					className="flex flex-wrap items-end gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						void change(t("That code is not right. Try the next one."), async () => {
							unwrap(await authClient.twoFactor.verifyTotp({ code: code.replace(/\s/g, "") }));
							setCodes(setup.codes);
							setSetup(null);
							setCode("");
							await refresh();
						});
					}}
				>
					<div className="flex-1 min-w-40">
						<Input
							label={t("Code from the app")}
							className="w-full"
							size="sm"
							inputMode="numeric"
							autoComplete="one-time-code"
							value={code}
							onChange={(e) => setCode(e.target.value)}
							required
						/>
					</div>
					<Button type="submit" variant="primary" size="sm" loading={busy}>
						{t("Turn on")}
					</Button>
					<Button type="button" variant="ghost" size="sm" onClick={() => setSetup(null)}>
						{t("Cancel")}
					</Button>
				</form>
				<Problem text={error} />
			</div>
		);
	}

	if (!enabled) {
		return (
			<>
				<PasswordForm
					label={t("Set up an authenticator app")}
					busy={busy}
					onSubmit={(password) =>
						change(t("The authenticator app could not be set up."), async () => {
							const answer = unwrap(await authClient.twoFactor.enable({ password })) as {
								totpURI: string;
								backupCodes: string[];
							};
							setSetup({ uri: answer.totpURI, codes: answer.backupCodes });
						})
					}
				/>
				<Problem text={error} />
			</>
		);
	}

	// An owner or administrator keeps it on; the Worker refuses to turn it off (ADR-0041).
	if (required)
		return (
			<p className="m-0 text-sm text-kumo-subtle">
				{t("Owners and administrators keep the authenticator app on.")}
			</p>
		);
	return (
		<>
			{mode === "idle" ? (
				<Button size="sm" onClick={() => setMode("off")}>
					{t("Turn off")}
				</Button>
			) : (
				<PasswordForm
					label={t("Turn off the second step")}
					variant="destructive"
					busy={busy}
					onSubmit={(password) =>
						change(t("The second step could not be turned off."), async () => {
							unwrap(await authClient.twoFactor.disable({ password }));
							setMode("idle");
							await refresh();
						})
					}
				/>
			)}
			<Problem text={error} />
		</>
	);
}
