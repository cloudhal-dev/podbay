// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Banner } from "@cloudflare/kumo";
import { UsersIcon } from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { usePhone } from "~/hooks/useDisplay";
import { dateLanguage, plural, t } from "~/i18n";
import { changeText } from "~/lib/member-change-words";
import { queryKeys } from "~/queries/keys";
import { useMailbox } from "~/queries/mailboxes";
import api from "~/services/api";

/** How many changes the notice names; the rest are counted and are on the members page. */
const NAMED = 3;

const day = (value: string) =>
	new Date(value).toLocaleString(dateLanguage(), { dateStyle: "medium", timeStyle: "short" });

/**
 * Tells an owner of the mailbox that someone who was not one of its owners changed its members
 * (#13): an owner or administrator of the instance, who can give themselves a membership or
 * replace the owners. It stands above the mail on every screen of the mailbox until this owner
 * says "Got it"; nothing on the page puts it away by itself.
 *
 * The Worker decides who is told and what: the changes come from the record every member change
 * writes, and "Got it" marks them seen for the signed-in owner and nobody else. Whoever made a
 * change cannot read this or mark it for the owners (both routes are an owner's).
 */
export default function ManagerChangesNotice({ mailboxId }: { mailboxId: string | undefined }) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const phone = usePhone();
	const { data: mailbox } = useMailbox(mailboxId);
	const owner = mailbox?.role === "owner";
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const { data } = useQuery({
		queryKey: queryKeys.members.managerChanges(mailboxId ?? ""),
		queryFn: () => api.managerChanges(mailboxId ?? ""),
		enabled: !!mailboxId && owner,
		// Coming back to the tab asks again: a change may have been made meanwhile.
		refetchOnWindowFocus: true,
	});
	if (!mailboxId || !owner || !data || data.total === 0 || data.upTo === null) return null;
	const upTo = data.upTo;
	const rest = data.total - Math.min(NAMED, data.changes.length);

	async function gotIt() {
		if (!mailboxId) return;
		setBusy(true);
		setFailed(false);
		try {
			const after = await api.managerChangesSeen(mailboxId, upTo);
			queryClient.setQueryData(queryKeys.members.managerChanges(mailboxId), after);
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	}

	const actions = (
		<>
			<Banner.Action
				variant="secondary"
				onClick={() => void navigate({ to: "/members/$mailboxId", params: { mailboxId } })}
			>
				{t("See the members")}
			</Banner.Action>
			<Banner.Action variant="primary" loading={busy} onClick={() => void gotIt()}>
				{t("Got it")}
			</Banner.Action>
		</>
	);
	return (
		<div className="shrink-0 border-b border-kumo-line p-2 print:hidden">
			<Banner
				variant="alert"
				icon={<UsersIcon weight="fill" />}
				title={t("The members of this mailbox were changed")}
				description={
					<div className="space-y-1">
						<p className="m-0">
							{t(
								"Someone who manages this instance, and was not an owner of this mailbox, changed who has access to it.",
							)}
						</p>
						<ul className="m-0 list-disc space-y-0.5 pl-5">
							{data.changes.slice(0, NAMED).map((change) => (
								<li key={`${change.at}-${change.change}-${change.person}`} className="break-words">
									<span>{changeText(change)}</span>{" "}
									<span className="text-kumo-subtle">{day(change.at)}</span>
								</li>
							))}
						</ul>
						{rest > 0 && (
							<p className="m-0">
								{plural(rest, "And {count} more change", "And {count} more changes")}
							</p>
						)}
						{/* On a phone the buttons go under the words: beside them they leave no room. */}
						{phone && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
						{failed && (
							<p role="alert" className="m-0 text-kumo-danger">
								{t("This could not be marked as seen. Try again.")}
							</p>
						)}
					</div>
				}
				action={phone ? undefined : actions}
			/>
		</div>
	);
}
