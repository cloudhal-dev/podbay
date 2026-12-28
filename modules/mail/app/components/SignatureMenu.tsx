// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, DropdownMenu } from "@cloudflare/kumo";
import { SignatureIcon } from "@phosphor-icons/react";
import type { Signature } from "../../shared/index";
import { t } from "../i18n/index";
import { signatureName } from "../lib/signatures";

/**
 * The Signature menu of the writing window (ADR-0022, decision 7): the mailbox's signatures by
 * name, and None. A choice replaces the signature the message has, or takes it out.
 */
export default function SignatureMenu({
	signatures,
	onChoose,
	disabled,
}: {
	signatures: readonly Signature[];
	onChoose: (id: string | null) => void;
	disabled?: boolean;
}) {
	return (
		<DropdownMenu>
			<DropdownMenu.Trigger
				render={
					<Button
						type="button"
						variant="ghost"
						shape="square"
						size="sm"
						icon={<SignatureIcon size={18} />}
						disabled={disabled}
						aria-label={t("Signature")}
					/>
				}
			/>
			<DropdownMenu.Content align="center">
				<DropdownMenu.Group>
					<DropdownMenu.Label>{t("Signature")}</DropdownMenu.Label>
					{signatures.map((signature) => (
						<DropdownMenu.Item key={signature.id} onClick={() => onChoose(signature.id)}>
							{signatureName(signature)}
						</DropdownMenu.Item>
					))}
				</DropdownMenu.Group>
				<DropdownMenu.Separator />
				<DropdownMenu.Item onClick={() => onChoose(null)}>{t("None")}</DropdownMenu.Item>
			</DropdownMenu.Content>
		</DropdownMenu>
	);
}
