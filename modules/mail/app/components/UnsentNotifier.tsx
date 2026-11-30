// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useKumoToastManager } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { Folders } from "../../shared/index";
import { t } from "../i18n/index";
import {
	isWatched,
	rememberTold,
	toldBefore,
	toldMark,
	unsentWords,
	untold,
} from "../lib/unsent-told";
import { emailListQuery } from "../queries/emails";
import { useFolders } from "../queries/folders";

/** The first page of Drafts, newest first: a message that came back is dated when it did. */
const DRAFTS = { folder: Folders.DRAFT, threaded: "false", page: "1", limit: "100" };

/**
 * Brings a message that came back unsent to the person (#34, ADR-0016 decision 9), not only
 * its mark in Drafts: a scheduled message that failed while the app was closed is told the
 * next time the mailbox is opened, and one that fails while it is open is told when the list
 * learns it. Each failure is told once in this browser. A message this tab is still watching
 * after Send is told by that note (`sayWhenGone` in `useSending`), not by this one.
 *
 * It reads only what the rail already reads: Drafts' count of messages not sent, and, when
 * there is one, the first page of Drafts with each message's `submission`.
 */
export default function UnsentNotifier({ mailboxId }: { mailboxId: string | undefined }) {
	const toasts = useKumoToastManager();
	const navigate = useNavigate();
	const { data: places } = useFolders(mailboxId);
	const notSent = places?.find((place) => place.id === Folders.DRAFT)?.notSent ?? 0;
	const { data } = useQuery({
		...emailListQuery(mailboxId, DRAFTS),
		enabled: !!mailboxId && notSent > 0,
	});

	useEffect(() => {
		if (!mailboxId || notSent === 0 || !data) return;
		const fresh = untold(data.emails, toldBefore(mailboxId), (id) => isWatched(mailboxId, id));
		if (fresh.length === 0) return;
		rememberTold(
			mailboxId,
			fresh.map((email) => toldMark(email.id, email.submission?.send_at ?? "")),
		);
		const words = unsentWords(fresh);
		const note: string = toasts.add({
			...words,
			variant: "error",
			timeout: 0,
			actions: [
				{
					children: t("Open Drafts"),
					variant: "ghost",
					onClick: () => {
						toasts.close(note);
						void navigate({
							to: "/mailbox/$mailboxId/emails/$folder",
							params: { mailboxId, folder: Folders.DRAFT },
						});
					},
				},
			],
		});
	}, [mailboxId, notSent, data, toasts, navigate]);

	return null;
}
