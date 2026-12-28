// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge } from "@cloudflare/kumo";
import { EnvelopeSimpleIcon } from "@phosphor-icons/react";
import Breakable from "~/components/Breakable";
import { m, t } from "~/i18n";
import type { Me } from "~/lib/session";
import { LinkRow, LinkRows } from "./parts";

const MAILBOX_ROLE = { owner: m("Owner"), sender: m("Sender"), reader: m("Reader") } as const;

/** The mailboxes a person can open, with what they are in each. */
export default function MailboxList({ mailboxes }: { mailboxes: Me["mailboxes"] }) {
	if (mailboxes.length === 0)
		return (
			<p className="m-0 text-sm text-kumo-subtle">
				{t("You are not a member of any mailbox yet. A mailbox owner can add you.")}
			</p>
		);
	return (
		<LinkRows>
			{mailboxes.map((mailbox) => (
				<LinkRow
					key={mailbox.address}
					icon={<EnvelopeSimpleIcon size={20} className="shrink-0 text-kumo-subtle" />}
					name={<Breakable text={mailbox.name} />}
					detail={<Breakable text={mailbox.address} />}
					end={<Badge variant="outline">{t(MAILBOX_ROLE[mailbox.role])}</Badge>}
					link={{ to: "/mailbox/$mailboxId", params: { mailboxId: mailbox.address } }}
				/>
			))}
		</LinkRows>
	);
}
