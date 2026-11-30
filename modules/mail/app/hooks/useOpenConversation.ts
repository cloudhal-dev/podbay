// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useNavigate } from "@tanstack/react-router";
import { sendsReadMarks } from "../lib/storage";
import { useMarkThreadRead, useUpdateEmail } from "../queries/emails";
import { useMailboxStorage } from "../queries/storage";
import type { Email } from "../types/index";
import { useUIStore } from "./useUIStore";

/** Whether a line in a list still has something unread in it. */
export const hasUnread = (email: Email): boolean =>
	email.thread_unread_count !== undefined ? email.thread_unread_count > 0 : !email.read;

/**
 * Opening a conversation from a list shows it and marks it read, the whole thread when it is one.
 * The list and the newer and older buttons of an open conversation open it the same way. With a
 * `page`, the conversation is on that page of the list, and the list behind it turns to the page
 * in the same navigation, so the address names both at once. While the mailbox is full no read
 * mark is sent: the mailbox would refuse it, and nothing is shown for that (ADR-0040, decision 5).
 */
export function useOpenConversation(
	mailboxId: string | undefined,
): (email: Email, page?: number) => void {
	const selectEmail = useUIStore((state) => state.selectEmail);
	const updateEmail = useUpdateEmail();
	const markThreadRead = useMarkThreadRead();
	const navigate = useNavigate();
	const { data: storage } = useMailboxStorage(mailboxId);

	return (email, page) => {
		if (page === undefined) selectEmail(email.id);
		else {
			void navigate({
				to: ".",
				search: ((previous: Record<string, unknown>) => ({
					...previous,
					page: page > 1 ? page : undefined,
					open: email.id,
				})) as never,
			});
		}
		if (!mailboxId || !hasUnread(email) || !sendsReadMarks(storage)) return;
		if (email.thread_id && (email.thread_count ?? 1) > 1) {
			markThreadRead.mutate({ mailboxId, threadId: email.thread_id });
		} else {
			updateEmail.mutate({ mailboxId, id: email.id, data: { read: true } });
		}
	};
}
