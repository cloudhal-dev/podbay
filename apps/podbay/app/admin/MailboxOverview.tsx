// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge, Loader } from "@cloudflare/kumo";
import { api, queryKeys, StorageMeter } from "@podbay/mail/app";
import CopyButton from "@podbay/ui/copy-button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { plural, t } from "~/i18n";
import Card, { Facts } from "./Card";
import DeleteMailbox from "./DeleteMailbox";
import type { MailboxTab } from "./MailboxPage";
import RecentEntries from "./RecentEntries";
import { MAILBOX_ROLE } from "./words";

/** How many of the members are named here; the rest are on their own tab. */
const MOST = 5;
const ORDER = ["owner", "sender", "reader"];

/**
 * A mailbox at a glance (#127), from what whoever manages the instance may read: its name and
 * addresses, who its members are and as what, and what was last done to it. How full it is, and
 * the way to its mail, are shown to its members only: managing is not reading.
 */
export default function MailboxOverview({
	mailbox,
}: {
	mailbox: Awaited<ReturnType<typeof api.listRegistry>>[number];
}) {
	const { id, address, role } = mailbox;
	const members = useQuery({
		queryKey: queryKeys.members.list(id),
		queryFn: () => api.listMembers(id),
	});
	const addresses = useQuery({
		queryKey: queryKeys.addresses(id),
		queryFn: () => api.listAddresses(id),
	});
	const aliases = (addresses.data?.addresses ?? []).filter((one) => !one.own).length;
	const list = [...(members.data ?? [])].sort(
		(one, other) => ORDER.indexOf(one.role) - ORDER.indexOf(other.role),
	);
	const more = list.length - MOST;
	const tab = (to: MailboxTab, label: string) => (
		<Link
			to="/admin/mailboxes/$mailboxId"
			params={{ mailboxId: id }}
			search={{ tab: to }}
			replace
			className="text-sm text-kumo-default underline"
		>
			{label}
		</Link>
	);

	return (
		<div className="space-y-6">
			<div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
				<div className="space-y-4 max-lg:order-last">
					<Card title={t("Members")} action={tab("members", t("Manage the members"))} flush>
						{members.isPending ? (
							<div className="flex justify-center py-6">
								<Loader />
							</div>
						) : list.length === 0 ? (
							<p className="m-0 px-4 py-3 text-sm text-kumo-subtle">
								{members.isError
									? t("The members could not be loaded.")
									: t("It has no members: nobody can read its mail.")}
							</p>
						) : (
							<ul className="m-0 list-none divide-y divide-kumo-line p-0">
								{list.slice(0, MOST).map((member) => (
									<li key={member.userId} className="flex items-center gap-3 px-4 py-2.5">
										<div className="min-w-0 flex-1">
											<Link
												to="/admin/people/$personId"
												params={{ personId: member.userId }}
												className="block truncate text-sm text-kumo-default underline"
											>
												{member.name}
											</Link>
											<p className="m-0 truncate text-xs text-kumo-subtle">{member.email}</p>
										</div>
										<Badge variant="outline">{t(MAILBOX_ROLE[member.role])}</Badge>
									</li>
								))}
								{more > 0 && (
									<li className="px-4 py-2.5 text-sm text-kumo-subtle">
										{plural(more, "and {count} more", "and {count} more")}
									</li>
								)}
							</ul>
						)}
					</Card>
					<RecentEntries
						title={t("What was last done to it")}
						filter={{ mailbox: address }}
						page={{ mailbox: mailbox.id }}
						none={t("The audit log has nothing about it.")}
					/>
				</div>
				<Card title={t("Details")} flush>
					<Facts
						of={[
							[t("Name"), mailbox.name],
							[
								t("Address"),
								<span key="address" className="inline-flex items-center gap-1">
									{address}
									<CopyButton text={address} label={t("Copy the address")} copied={t("Copied!")} />
								</span>,
							],
							[
								t("Aliases"),
								addresses.data
									? aliases > 0
										? tab("addresses", plural(aliases, "{count} alias", "{count} aliases"))
										: tab("addresses", t("none"))
									: "…",
							],
							[
								t("Owners"),
								mailbox.owners.length > 0 ? (
									mailbox.owners.join(", ")
								) : (
									<Badge key="nobody" variant="warning">
										{t("nobody")}
									</Badge>
								),
							],
							[t("You"), role === null ? t("Not a member") : t(MAILBOX_ROLE[role])],
						]}
					/>
					<div className="border-t border-kumo-line px-4 py-3">
						{role === null ? (
							<p className="m-0 text-sm text-kumo-subtle">
								{t("How full it is, its figures and its mail are shown to its members only.")}
							</p>
						) : (
							<StorageMeter mailboxId={id} />
						)}
					</div>
				</Card>
			</div>
			<DeleteMailbox mailboxId={id} address={address} isOwner={role === "owner"} />
		</div>
	);
}
