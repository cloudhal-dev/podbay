// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button } from "@cloudflare/kumo";
import { t } from "../../i18n/index";

/**
 * A mailbox's list of senders that is only taken from here, each by its whole address: the
 * trusted senders (ADR-0035) and the senders whose remote images are shown (ADR-0021). Everyone
 * who reads the mailbox sees it; an owner takes a sender off.
 */
export default function SenderList({
	id,
	title,
	about,
	empty,
	senders,
	isError,
	canChange,
	onRemove,
}: {
	/** The id of the heading, which names the section. */
	id: string;
	title: string;
	about: string;
	/** What stands in place of a list with nobody on it. */
	empty: string;
	senders: readonly { sender: string }[];
	isError: boolean;
	canChange: boolean;
	onRemove: (sender: string) => void;
}) {
	return (
		<section aria-labelledby={id}>
			<div className="border-b border-kumo-line pb-4">
				<h3 id={id} className="m-0 text-sm font-semibold text-kumo-default">
					{title}
				</h3>
				<p className="m-0 mt-1 text-xs text-kumo-subtle">{about}</p>
			</div>
			{isError ? (
				<p role="alert" className="py-8 text-center text-sm text-kumo-danger">
					{t("The list could not be loaded.")}
				</p>
			) : senders.length === 0 ? (
				<p className="py-8 text-center text-sm text-kumo-subtle">{empty}</p>
			) : (
				<ul className="m-0 list-none p-0">
					{senders.map((one) => (
						<li
							key={one.sender}
							className="flex items-center justify-between gap-3 border-b border-kumo-line py-2 text-sm"
						>
							<span className="min-w-0 break-all text-kumo-default">{one.sender}</span>
							{canChange && (
								<Button variant="ghost" size="sm" onClick={() => onRemove(one.sender)}>
									{t("Remove")}
								</Button>
							)}
						</li>
					))}
				</ul>
			)}
			{!canChange && (
				<p className="m-0 pt-4 text-xs text-kumo-subtle">
					{t("An owner of this mailbox can take a sender off this list.")}
				</p>
			)}
		</section>
	);
}
