// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Meter, Tooltip } from "@cloudflare/kumo";
import { DatabaseIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import type { MailboxStorage } from "../../shared/index";
import { dateLanguage, t } from "../i18n/index";
import { keptIn, percentOf, sizeText } from "../lib/storage";
import { useMailboxStorage } from "../queries/storage";

/** The colour of the filled bar: the app's warning and danger tones from the steps on. */
const TONE = {
	ok: undefined,
	warn: "from-kumo-warning via-kumo-warning to-kumo-warning",
	refusing: "from-kumo-danger via-kumo-danger to-kumo-danger",
	full: "from-kumo-danger via-kumo-danger to-kumo-danger",
} as const;

/**
 * What the mailbox keeps (ADR-0027, decision 1, as ADR-0047 changes it): at the foot of the rail,
 * in its settings and with its figures, for every member.
 *
 * The number is everything: the text of messages, in the mailbox's own database, and originals
 * and files, in the instance's bucket. The bucket has no limit, so no bar stands beside it. Only
 * the database has one, and the bar is that part's alone: always in the settings, and in the rail
 * from the step on where the mailbox warns. Wherever the limit is shown and nobody chose it, it
 * says so and who can change it (ADR-0027, decision 4).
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
	/** In the settings: where each part is kept, and what gives room. */
	detailed?: boolean;
}) {
	const asked = useMailboxStorage(storage === undefined ? mailboxId : undefined);
	const data = storage ?? asked.data;
	if (!data) return null;
	const locale = dateLanguage();
	const total = keptIn(data);
	const size = total === null ? t("not known yet") : sizeText(total, locale);
	const used = sizeText(data.used, locale);
	const limit = sizeText(data.limit, locale);
	const room = t("{used} of {limit} used", { used, limit });
	const filling = data.state !== "ok";
	if (collapsed) {
		const words = filling
			? t("Text and search: {size}", { size: room })
			: t("Storage: {size}", { size });
		return (
			<Tooltip content={words} side="right" asChild>
				<span
					role="img"
					aria-label={words}
					className={`mx-auto flex h-9 w-9 items-center justify-center ${
						filling ? "text-kumo-danger" : "text-kumo-subtle"
					}`}
				>
					<DatabaseIcon size={18} />
				</span>
			</Tooltip>
		);
	}
	const meter = (
		<Meter
			label={t("Text and search")}
			value={percentOf(data)}
			// The rail is narrow: the two sizes alone, on one line.
			customValue={detailed ? room : `${used} / ${limit}`}
			indicatorClassName={TONE[data.state]}
		/>
	);
	const assumed = data.assumed && (
		<Note>
			{t(
				"The limit is assumed to be the Workers Free plan's. An owner or administrator of this instance can change it.",
			)}
		</Note>
	);
	if (!detailed) {
		return (
			<div className="grid gap-2">
				<Line name={t("Storage")} value={size} />
				{filling && (
					<div className="grid gap-1">
						{meter}
						{assumed}
					</div>
				)}
			</div>
		);
	}
	return (
		<div className="grid gap-4">
			<Line name={t("Storage in all")} value={size} strong />
			<div className="grid gap-1">
				<Line
					name={t("Messages as they arrived, and files")}
					value={data.files === null ? t("not known yet") : sizeText(data.files, locale)}
				/>
				<Note>
					{t(
						"Kept in this instance's storage bucket (R2), which has no size limit. What all mailboxes keep there counts towards the account's Cloudflare bill.",
					)}
				</Note>
			</div>
			<div className="grid gap-1">
				{meter}
				<Note>
					{t(
						"Kept in the mailbox's own database, the only part with a limit. Deleting messages for good and emptying Trash and Spam give room in both.",
					)}
				</Note>
				{assumed}
			</div>
		</div>
	);
}

/** What is kept, and how much of it. */
function Line({ name, value, strong }: { name: string; value: string; strong?: boolean }) {
	return (
		<p
			className={`m-0 flex items-baseline justify-between gap-3 ${
				strong ? "text-sm font-medium text-kumo-default" : "text-xs text-kumo-subtle"
			}`}
		>
			<span>{name}</span>
			<span className="shrink-0 tabular-nums text-kumo-default">{value}</span>
		</p>
	);
}

function Note({ children }: { children: ReactNode }) {
	return <p className="m-0 text-xs text-kumo-subtle">{children}</p>;
}
