// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button } from "@cloudflare/kumo";
import { Folders } from "../../shared/index";
import { useDisplay } from "../hooks/useDisplay";
import { useEmptyPlace } from "../hooks/useEmptyPlace";
import { plural, t } from "../i18n/index";

/**
 * The line above Trash and Spam: how much is there, and one button that deletes all of it for
 * good (ADR-0009). It asks first and says how much goes (`useEmptyPlace`). The mailbox deletes in
 * batches, so the line says how far it is; leaving the page stops it where it is, and what was
 * deleted stays deleted.
 */
export default function EmptyPlace({
	mailboxId,
	place,
	count,
}: {
	mailboxId: string;
	place: string | undefined;
	/** The lines of the list: conversations, or messages when conversations are off. */
	count: number;
}) {
	const conversations = useDisplay((state) => state.conversationView);
	const { gone, empty } = useEmptyPlace(mailboxId);

	const trash = place === Folders.TRASH;
	if ((!trash && place !== Folders.SPAM) || count === 0 || !place) return null;

	const holds = conversations
		? plural(count, "{count} conversation", "{count} conversations")
		: plural(count, "{count} message", "{count} messages");

	return (
		<div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-kumo-line bg-kumo-recessed/60 px-4 py-2 text-xs text-kumo-subtle print:hidden">
			{gone === null ? (
				<>
					<span>
						{trash
							? t("{holds} in Trash. Nothing here is deleted by itself.", { holds })
							: t("{holds} in Spam. Nothing here is deleted by itself.", { holds })}
					</span>
					<Button variant="ghost" size="sm" onClick={() => void empty(place, holds)}>
						{trash ? t("Empty Trash now") : t("Delete all spam now")}
					</Button>
				</>
			) : (
				<span role="status">
					{plural(gone, "Deleting: {count} message so far", "Deleting: {count} messages so far")}
				</span>
			)}
		</div>
	);
}
