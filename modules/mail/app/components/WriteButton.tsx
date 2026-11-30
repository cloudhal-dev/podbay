// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button } from "@cloudflare/kumo";
import { PencilSimpleIcon } from "@phosphor-icons/react";
import { useUIStore } from "../hooks/useUIStore";
import { t } from "../i18n/index";

/**
 * Room under the last line of a list or a conversation for the button below, so nothing it
 * covers is out of reach: on a phone only, where the button is shown.
 */
export const ROOM_FOR_WRITING = "pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0 print:pb-0";

/**
 * Writing, one tap away on a phone (#52). Below the width where the rail stands beside the mail
 * (`md`, as in `modules/mail/app/routes/mailbox.tsx`) the rail with its Compose is closed, so this button floats
 * at the bottom right over the list and an open conversation. It does what the rail's Compose
 * does, and gives way while a message is being written, in the window or under a conversation.
 */
export default function WriteButton() {
	const isComposing = useUIStore((state) => state.isComposing);
	const startCompose = useUIStore((state) => state.startCompose);
	if (isComposing) return null;
	return (
		<div className="fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-20 md:hidden print:hidden">
			<Button
				variant="primary"
				size="lg"
				icon={<PencilSimpleIcon size={18} />}
				onClick={() => startCompose()}
				className="shadow-lg"
			>
				{t("Compose")}
			</Button>
		</div>
	);
}
