// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button } from "@cloudflare/kumo";
import { useState } from "react";
import { useConversationActions } from "../hooks/useConversationActions";
import { plural, t } from "../i18n/index";
import { type Progress, progressWords } from "../lib/deed-words";
import type { Label } from "../types/index";

/**
 * The line above a label's list (issue #35): how much carries the label, and one button that
 * empties it. A label is not a place, so emptying it moves everything that carries it to Trash,
 * as a deed on everything: the mailbox counts, the app asks with that count as it does before
 * emptying Trash, and the note offers Undo for an hour. What is in Trash and Spam is not in a
 * label's list and is left alone; from Trash it is deleted for good by emptying Trash.
 */
export default function EmptyLabel({
	mailboxId,
	label,
	count,
}: {
	mailboxId: string;
	label: Label;
	/** The messages of the list. */
	count: number;
}) {
	const actions = useConversationActions(mailboxId);
	const [progress, setProgress] = useState<Progress | null>(null);
	if (count === 0 && progress === null) return null;

	return (
		<div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-kumo-line bg-kumo-recessed/60 px-4 py-2 text-xs text-kumo-subtle print:hidden">
			{progress === null ? (
				<>
					<span>
						{t("{holds} with this label. Emptying it moves them to Trash.", {
							holds: plural(count, "{count} message", "{count} messages"),
						})}
					</span>
					<Button
						variant="ghost"
						size="sm"
						onClick={() =>
							void actions.everything(
								{ label: label.id },
								{ kind: "emptyLabel", label },
								setProgress,
							)
						}
					>
						{t("Empty this label now")}
					</Button>
				</>
			) : (
				<span role="status">{progressWords(progress)}</span>
			)}
		</div>
	);
}
