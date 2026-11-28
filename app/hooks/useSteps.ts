// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useOpenConversation } from "~/hooks/useOpenConversation";
import { useUIStore } from "~/hooks/useUIStore";
import { stepFrom, type Way } from "~/lib/steps";
import type { Email } from "~/types";

/** Where the page of a list on screen stands in the whole list, and how to fetch another page. */
export interface ListPaging {
	page: number;
	pageSize: number;
	/** How many lines the whole list has. */
	total: number;
	/** The lines of another page of the same list, through the list's own query and cache. */
	fetchPage: (page: number) => Promise<Email[]>;
}

/**
 * Newer and Older of an open conversation: to the line above or below it in the list it was
 * opened from, and across the end of the page to the page beside it, which then turns. Each is
 * left out where there is nowhere to go, and while the page holding the conversation is unknown.
 */
export function useSteps(
	mailboxId: string | undefined,
	emailId: string,
	siblings: readonly Email[],
	paging: ListPaging | undefined,
): { newer?: () => void; older?: () => void } {
	const open = useOpenConversation(mailboxId);
	const list = {
		ids: siblings.map((sibling) => sibling.id),
		page: paging?.page ?? 1,
		pageSize: paging?.pageSize ?? siblings.length,
		total: paging?.total ?? siblings.length,
	};

	const go = (way: Way): (() => void) | undefined => {
		const step = stepFrom(list, emailId, way);
		if (!step) return undefined;
		if (step.page === list.page) {
			const here = typeof step.at === "number" ? siblings[step.at] : siblings.at(-1);
			return here ? () => open(here) : undefined;
		}
		const fetchPage = paging?.fetchPage;
		if (!fetchPage) return undefined;
		return () => {
			void fetchPage(step.page).then(
				(emails) => {
					const there = step.at === "last" ? emails.at(-1) : emails[step.at];
					// Only while this conversation is still the one open: the reader may have gone on.
					if (there && useUIStore.getState().selectedEmailId === emailId) open(there, step.page);
				},
				// A page that could not be fetched leaves the reader where they are.
				() => undefined,
			);
		};
	};

	return { newer: go("newer"), older: go("older") };
}
