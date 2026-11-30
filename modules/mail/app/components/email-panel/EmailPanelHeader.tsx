// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { AlarmIcon, BellSlashIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { plural, t } from "../../i18n/index";
import { timeWords } from "../../lib/sending-words";

interface EmailPanelHeaderProps {
	subject: string;
	/** The chips of the labels the conversation carries, beside the subject. */
	labels?: ReactNode;
	messageCount: number;
	showThreadCount: boolean;
	/** The conversation is muted (ADR-0010, decision 7): the header says so. */
	muted?: boolean;
	/** In Snoozed, when the conversation comes back. */
	snoozedUntil?: string | null;
}

export default function EmailPanelHeader({
	subject,
	labels,
	messageCount,
	showThreadCount,
	muted,
	snoozedUntil,
}: EmailPanelHeaderProps) {
	return (
		<div className="shrink-0 px-4 pt-4 pb-2 md:px-6">
			<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
				<h2 className="text-[22px] leading-7 font-normal text-kumo-default">
					{subject || t("(no subject)")}
				</h2>
				{labels}
			</div>
			{muted && (
				<p className="mt-1 mb-0 flex items-center gap-1.5 text-xs text-kumo-subtle">
					<BellSlashIcon size={13} aria-hidden="true" />
					{t(
						"Muted. Later mail of it goes to Archive, unless it is sent to this mailbox directly.",
					)}
				</p>
			)}
			{snoozedUntil && (
				<p className="mt-1 mb-0 flex items-center gap-1.5 text-xs text-kumo-subtle">
					<AlarmIcon size={13} aria-hidden="true" />
					{t("Snoozed until {time}", { time: timeWords(snoozedUntil) })}
				</p>
			)}
			{showThreadCount && (
				<span className="text-xs text-kumo-subtle mt-0.5 block">
					{plural(
						messageCount,
						"{count} message in this conversation",
						"{count} messages in this conversation",
					)}
				</span>
			)}
		</div>
	);
}
