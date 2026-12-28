// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useFeatures } from "@podbay/mail/app";
import { Section } from "~/components/security/parts";
import { t } from "~/i18n";
import { useMe } from "~/lib/session";
import MailboxList from "./MailboxList";
import { Head } from "./parts";

/**
 * What the person can open, and where the keys of their programs are. The keys have a screen
 * already, beside the mail they open; this page says where and does not repeat it.
 */
export default function MailboxesPage() {
	const { data: me } = useMe();
	const { mcp } = useFeatures();
	if (!me) return null;
	return (
		<>
			<Head
				title={t("Your mailboxes")}
				about={t("The mailboxes you can open. Their owners decide who can.")}
			/>
			<Section
				title={t("Mailboxes")}
				about={t(
					"An owner manages the mailbox, a sender reads and sends, and a reader only reads.",
				)}
			>
				<MailboxList mailboxes={me.mailboxes} />
			</Section>
			{mcp && (
				<Section
					title={t("Keys for programs")}
					about={t(
						"An AI client opens your mailboxes with a key of its own. Your keys are beside your mail: open a mailbox on a wide screen, then MCP in the panel on the right. There you make a key, see what it opens and revoke it.",
					)}
				/>
			)}
		</>
	);
}
