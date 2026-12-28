// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Input } from "@cloudflare/kumo";
import { useState } from "react";
import { t } from "~/i18n";

/** The person's password for one change. It is dropped as soon as it was handed on. */
export default function PasswordForm({
	label,
	busy,
	onSubmit,
	variant = "secondary",
}: {
	label: string;
	busy: boolean;
	onSubmit: (password: string) => void;
	variant?: "secondary" | "destructive";
}) {
	const [password, setPassword] = useState("");
	return (
		<form
			className="flex flex-wrap items-end gap-2"
			onSubmit={(event) => {
				event.preventDefault();
				onSubmit(password);
				setPassword("");
			}}
		>
			<div className="flex-1 min-w-48">
				<Input
					label={t("Your password")}
					className="w-full"
					type="password"
					size="sm"
					autoComplete="current-password"
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					required
				/>
			</div>
			<Button type="submit" variant={variant} size="sm" loading={busy}>
				{label}
			</Button>
		</form>
	);
}
