// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Banner, Loader, Tabs } from "@cloudflare/kumo";
import { api, MailboxFigures, queryKeys } from "@podbay/mail/app";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import MailboxById from "~/components/MailboxById";
import { t } from "~/i18n";
import MailboxAddresses from "./MailboxAddresses";
import MailboxMembers from "./MailboxMembers";
import MailboxOverview from "./MailboxOverview";
import PageHead from "./PageHead";
import { useAdminTitle } from "./useAdminTitle";

/**
 * One mailbox of the instance (#127): what it is at a glance, its figures when the viewer is a
 * member of it (ADR-0019), who its members are with the record of their changes, the addresses it
 * answers to (ADR-0036), and deleting it, apart from the rest at the foot of its overview.
 */
/** The parts of a mailbox's page, each a tab. */
export const MAILBOX_TABS = ["overview", "figures", "members", "addresses", "history"] as const;
export type MailboxTab = (typeof MAILBOX_TABS)[number];

export default function MailboxPage() {
	// A link from before names the mailbox by its address; one that matches none shows the page,
	// which says that there is no such mailbox and asks nothing about it.
	return (
		<MailboxById missing={<Shown />}>
			<Shown />
		</MailboxById>
	);
}

function Shown() {
	const { mailboxId = "" } = useParams({ strict: false });
	const { tab = "overview" } = useSearch({ strict: false }) as { tab?: MailboxTab };
	const navigate = useNavigate();
	const { data: registry = [], isPending } = useQuery({
		queryKey: queryKeys.registry,
		queryFn: api.listRegistry,
	});
	const mailbox = registry.find((one) => one.id === mailboxId);
	const name = mailbox?.address ?? t("Mailbox");
	useAdminTitle(name, t("Mailboxes"));

	return (
		<>
			<PageHead
				crumbs={[{ label: t("Mailboxes"), to: "/admin/mailboxes" }, { label: name }]}
				title={name}
				description={mailbox?.name}
				actions={
					mailbox?.role && (
						<Link
							to="/mailbox/$mailboxId"
							params={{ mailboxId }}
							className="text-sm text-kumo-default underline"
						>
							{t("Read its mail")}
						</Link>
					)
				}
				tabs={
					mailbox && (
						<Tabs
							variant="underline"
							value={tab}
							onValueChange={(next) =>
								void navigate({
									to: "/admin/mailboxes/$mailboxId",
									params: { mailboxId },
									search: { tab: next === "overview" ? undefined : (next as MailboxTab) },
									replace: true,
								})
							}
							tabs={[
								{ value: "overview", label: t("Overview") },
								{ value: "figures", label: t("Figures") },
								{ value: "members", label: t("Members") },
								{ value: "addresses", label: t("Addresses") },
								{ value: "history", label: t("History") },
							]}
						/>
					)
				}
			/>
			{isPending ? (
				<div className="flex justify-center py-6">
					<Loader />
				</div>
			) : !mailbox ? (
				<Banner
					variant="error"
					text={t("This mailbox does not exist, or you may not see its members.")}
				/>
			) : tab === "figures" ? (
				// A mailbox's figures are its members' (ADR-0019, decision 2): managing the instance
				// is not reading a mailbox, so nothing is asked for one the viewer is not a member of.
				mailbox.role === null ? (
					<Banner
						variant="default"
						text={t(
							"A mailbox's figures are shown to its members. You are not a member of this one.",
						)}
					/>
				) : (
					<MailboxFigures mailboxId={mailboxId} />
				)
			) : tab === "members" ? (
				<MailboxMembers mailboxId={mailboxId} part="members" />
			) : tab === "addresses" ? (
				<MailboxAddresses mailboxId={mailboxId} />
			) : tab === "history" ? (
				<MailboxMembers mailboxId={mailboxId} part="history" />
			) : (
				<MailboxOverview mailbox={mailbox} />
			)}
		</>
	);
}
