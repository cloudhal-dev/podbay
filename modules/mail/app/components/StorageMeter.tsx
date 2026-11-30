// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Meter, Tooltip } from "@cloudflare/kumo";
import { DatabaseIcon } from "@phosphor-icons/react";
import type { MailboxStorage } from "../../shared/index";
import { dateLanguage, t } from "../i18n/index";
import { percentOf, sizeText } from "../lib/storage";
import { useMailboxStorage } from "../queries/storage";

/** The colour of the filled bar: the app's warning and danger tones from the steps on. */
const TONE = {
	ok: undefined,
	warn: "from-kumo-warning via-kumo-warning to-kumo-warning",
	refusing: "from-kumo-danger via-kumo-danger to-kumo-danger",
	full: "from-kumo-danger via-kumo-danger to-kumo-danger",
} as const;

/**
 * How full the mailbox is (ADR-0027, decision 1): at the foot of the rail and in the mailbox's
 * settings, for every member. The size the mailbox read of itself against the instance's limit;
 * when nobody chose the limit, it says so and who can change it (decision 4). Only the text of
 * messages counts: originals and files are kept apart and are not in the size (decision 11).
 */
export default function StorageMeter({
	mailboxId,
	storage,
	collapsed = false,
	detailed = false,
}: {
	mailboxId: string;
	/** What was read already, with the mailbox's figures; asked for when not given. */
	storage?: MailboxStorage;
	/** The rail is drawn as icons: the meter is an icon with its words as a tooltip. */
	collapsed?: boolean;
	/** In the settings: the words under the meter as well. */
	detailed?: boolean;
}) {
	const asked = useMailboxStorage(storage === undefined ? mailboxId : undefined);
	const data = storage ?? asked.data;
	if (!data) return null;
	const locale = dateLanguage();
	const words = t("{used} of {limit} used", {
		used: sizeText(data.used, locale),
		limit: sizeText(data.limit, locale),
	});
	if (collapsed) {
		return (
			<Tooltip content={words} side="right" asChild>
				<span
					role="img"
					aria-label={words}
					className={`mx-auto flex h-9 w-9 items-center justify-center ${
						data.state === "ok" ? "text-kumo-subtle" : "text-kumo-danger"
					}`}
				>
					<DatabaseIcon size={18} />
				</span>
			</Tooltip>
		);
	}
	return (
		<div className="space-y-1">
			<Meter
				label={t("Storage")}
				value={percentOf(data)}
				customValue={words}
				indicatorClassName={TONE[data.state]}
			/>
			{data.assumed && (
				<p className="m-0 text-xs text-kumo-subtle">
					{t(
						"The limit is assumed to be the Workers Free plan's. An owner or administrator of this instance can change it.",
					)}
				</p>
			)}
			{detailed && (
				<p className="m-0 text-xs text-kumo-subtle">
					{t(
						"The text of messages fills a mailbox; attached files and originals are kept apart and do not count. Deleting messages for good and emptying Trash and Spam give room.",
					)}
				</p>
			)}
		</div>
	);
}
