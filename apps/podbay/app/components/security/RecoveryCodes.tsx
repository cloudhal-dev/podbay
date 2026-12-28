// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button } from "@cloudflare/kumo";
import CopyButton from "@podbay/ui/copy-button";
import { useState } from "react";
import { useFreshProof } from "~/components/FreshProof";
import PasswordForm from "~/components/security/PasswordForm";
import { message, Problem } from "~/components/security/parts";
import { t } from "~/i18n";
import { authClient, unwrap } from "~/lib/auth-client";

/** Recovery codes, shown once. They exist only in this component's state. */
export function CodesOnce({ codes, onDone }: { codes: string[]; onDone: () => void }) {
	return (
		<div className="rounded-lg border border-kumo-line bg-kumo-tint p-3 space-y-2">
			<p className="text-sm font-medium text-kumo-default">
				{t(
					"Save these recovery codes somewhere safe. Each one signs you in once if you lose your authenticator app. They are shown only now.",
				)}
			</p>
			<div className="flex items-start gap-1">
				<code className="flex-1 grid grid-cols-2 gap-x-4 gap-y-1 rounded-md bg-kumo-base px-3 py-2 text-xs text-kumo-default">
					{codes.map((code) => (
						<span key={code}>{code}</span>
					))}
				</code>
				<CopyButton
					text={codes.join("\n")}
					label={t("Copy the recovery codes")}
					copied={t("Copied!")}
				/>
			</div>
			<Button variant="secondary" size="sm" onClick={onDone}>
				{t("I have saved them")}
			</Button>
		</div>
	);
}

/** New recovery codes in place of the old ones, which stop working. Only while the app is on. */
export default function RecoveryCodes() {
	const withFreshProof = useFreshProof();
	const [codes, setCodes] = useState<string[] | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	if (codes) return <CodesOnce codes={codes} onDone={() => setCodes(null)} />;
	return (
		<>
			<PasswordForm
				label={t("Replace my recovery codes")}
				busy={busy}
				onSubmit={async (password) => {
					setBusy(true);
					setError(null);
					try {
						await withFreshProof(async () => {
							const answer = unwrap(
								await authClient.twoFactor.generateBackupCodes({ password }),
							) as { backupCodes: string[] };
							setCodes(answer.backupCodes);
						});
					} catch (caught) {
						setError(message(caught, t("New recovery codes could not be made.")));
					} finally {
						setBusy(false);
					}
				}}
			/>
			<Problem text={error} />
		</>
	);
}
