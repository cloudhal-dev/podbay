// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Banner } from "@cloudflare/kumo";
import { DatabaseIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Folders } from "../../shared/index";
import { usePhone } from "../hooks/useDisplay";
import { useEmptyPlace } from "../hooks/useEmptyPlace";
import { plural, t } from "../i18n/index";
import { percentOf, writesRefused } from "../lib/storage";
import { useMailboxStorage } from "../queries/storage";

/**
 * Tells every member, above every screen of the mailbox, that it is filling up (ADR-0027,
 * decisions 2, 3 and 11; ADR-0040, decision 5):
 *
 * - from 80 percent, a note of what gives room, which can be put away until the mailbox is
 *   opened again;
 * - from 95 percent, that new mail is refused, and from 98 percent that nothing new is saved;
 * - when full, that mail can be read and deleted for good and nothing else changes.
 *
 * From 95 percent it offers emptying Trash and Spam, each with ADR-0009's question. Never by
 * mail: a notice in the Inbox is something a stranger can imitate (ADR-0027, decision 14).
 */
export default function StorageNotice({ mailboxId }: { mailboxId: string | undefined }) {
	const phone = usePhone();
	const { data } = useMailboxStorage(mailboxId);
	const { gone, empty } = useEmptyPlace(mailboxId ?? "");
	const [hidden, setHidden] = useState(false);
	if (!mailboxId || !data || data.state === "ok") return null;
	if (data.state === "warn" && hidden) return null;

	const room = t(
		"Deleting messages for good and emptying Trash and Spam give room; it is the text of a message that fills a mailbox. Moving to Trash gives no room until Trash is emptied.",
	);
	const title =
		data.state === "full"
			? t("This mailbox is full")
			: data.state === "refusing"
				? t("This mailbox is refusing new mail")
				: t("This mailbox is filling up");
	const said =
		data.state === "full"
			? t(
					"Mail can be read and deleted for good. New mail is refused and nothing else can be changed until there is room.",
				)
			: data.state === "refusing"
				? writesRefused(data)
					? t(
							"Mail sent to it is refused, and nothing new can be saved here: no draft, no message sent, no label or filter. Moving and marking mail still work.",
						)
					: t("Mail sent to it is refused, and its senders are told the mailbox is full.")
				: t("{percent}% of its room is used. New mail is refused from 95%.", {
						percent: String(Math.floor(percentOf(data))),
					});

	const actions =
		gone !== null ? null : data.state === "warn" ? (
			<Banner.Action variant="secondary" onClick={() => setHidden(true)}>
				{t("Got it")}
			</Banner.Action>
		) : (
			<>
				<Banner.Action variant="secondary" onClick={() => void empty(Folders.SPAM)}>
					{t("Delete all spam")}
				</Banner.Action>
				<Banner.Action variant="primary" onClick={() => void empty(Folders.TRASH)}>
					{t("Empty Trash")}
				</Banner.Action>
			</>
		);
	return (
		<div className="shrink-0 border-b border-kumo-line p-2 print:hidden">
			<Banner
				variant={data.state === "warn" ? "alert" : "error"}
				icon={<DatabaseIcon weight="fill" />}
				title={title}
				description={
					<div className="space-y-1">
						<p className="m-0">{said}</p>
						<p className="m-0">{room}</p>
						{gone !== null && (
							<p role="status" className="m-0">
								{plural(
									gone,
									"Deleting: {count} message so far",
									"Deleting: {count} messages so far",
								)}
							</p>
						)}
						{/* On a phone the buttons go under the words: beside them they leave no room. */}
						{phone && actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
					</div>
				}
				action={phone ? undefined : (actions ?? undefined)}
			/>
		</div>
	);
}
