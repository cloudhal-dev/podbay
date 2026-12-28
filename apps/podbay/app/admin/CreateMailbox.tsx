// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Input, LayerDialog, Select, Text, useKumoToastManager } from "@cloudflare/kumo";
import { refusalWords } from "@podbay/client/requests";
import { useCreateMailbox } from "@podbay/mail/app";
import { type FormEvent, useEffect, useState } from "react";
import { t } from "~/i18n";

/** Making a mailbox: an address on one of the instance's domains, and a name. */
export default function CreateMailbox({
	open,
	onOpenChange,
	domains,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	domains: string[];
}) {
	const toasts = useKumoToastManager();
	const createMailbox = useCreateMailbox();
	const [prefix, setPrefix] = useState("");
	const [domain, setDomain] = useState("");
	const [name, setName] = useState("");
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (domains.length > 0 && !domain) setDomain(domains[0] ?? "");
	}, [domains, domain]);

	async function create(event: FormEvent) {
		event.preventDefault();
		setError(null);
		if (!prefix || !domain) {
			setError(t("Please fill in all fields"));
			return;
		}
		try {
			await createMailbox.mutateAsync({ email: `${prefix}@${domain}`, name: name || prefix });
			toasts.add({ title: t("Mailbox created successfully!") });
			onOpenChange(false);
		} catch (caught) {
			setError(refusalWords(caught, t("Failed to create mailbox")));
		}
	}

	return (
		<LayerDialog.Root open={open} onOpenChange={onOpenChange}>
			<LayerDialog.Content size="sm">
				<LayerDialog.Title>{t("Create a mailbox")}</LayerDialog.Title>
				<LayerDialog.Body>
					<form id="create-mailbox" onSubmit={create} className="space-y-4">
						{error && (
							<Text variant="error" size="sm">
								{error}
							</Text>
						)}
						<div>
							<span className="mb-1.5 block text-sm font-medium text-kumo-default">
								{t("Email Address")}
							</span>
							<div className="flex items-center gap-2">
								<div className="flex-1">
									<Input
										aria-label={t("Address prefix")}
										placeholder={t("info")}
										size="sm"
										value={prefix}
										onChange={(event) => setPrefix(event.target.value)}
										required
									/>
								</div>
								<span className="text-sm text-kumo-subtle">@</span>
								{domains.length > 1 ? (
									<div className="flex-1">
										<Select
											aria-label={t("Domain")}
											value={domain}
											onValueChange={(value) => {
												if (value) setDomain(value);
											}}
										>
											{domains.map((one) => (
												<Select.Option key={one} value={one}>
													{one}
												</Select.Option>
											))}
										</Select>
									</div>
								) : (
									<span className="text-sm text-kumo-subtle">{domain || t("no domain")}</span>
								)}
							</div>
						</div>
						<Input
							label={t("Display Name (optional)")}
							placeholder={t("Info")}
							size="sm"
							value={name}
							onChange={(event) => setName(event.target.value)}
						/>
					</form>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t("Cancel")}>
					<LayerDialog.Action
						type="submit"
						form="create-mailbox"
						loading={createMailbox.isPending}
						disabled={!domain}
					>
						{t("Create")}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
