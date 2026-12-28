// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge, Button, DropdownMenu, Empty } from "@cloudflare/kumo";
import {
	CopyIcon,
	EnvelopeSimpleIcon,
	ListMagnifyingGlassIcon,
	PlusIcon,
	TrayIcon,
	UsersIcon,
} from "@phosphor-icons/react";
import { api, queryKeys } from "@podbay/mail/app";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { plural, t } from "~/i18n";
import { useDeeds } from "./deeds";
import Listing, { RowMenu } from "./Listing";
import PageHead from "./PageHead";
import { useCopyAddress } from "./PeoplePage";
import { useAdminTitle } from "./useAdminTitle";
import { MAILBOX_ROLE } from "./words";

/**
 * Every mailbox of the instance (#127): its address and name, how many members it has and who
 * owns it, and what you are in it. Each has a page of its own. Managing is not reading: this
 * lists no mail, and a mailbox you are not a member of stays closed to you.
 */
export default function MailboxesPage() {
	useAdminTitle(t("Mailboxes"));
	const { createMailbox } = useDeeds();
	const copy = useCopyAddress();
	const mailboxes = useQuery({ queryKey: queryKeys.registry, queryFn: api.listRegistry });
	const create = createMailbox && (
		<Button variant="primary" icon={<PlusIcon size={16} />} onClick={createMailbox}>
			{t("New Mailbox")}
		</Button>
	);

	return (
		<>
			<PageHead
				crumbs={[{ label: t("Mailboxes") }]}
				title={t("Mailboxes")}
				description={t(
					"You manage who the members of every mailbox are. You read only the mailboxes you are a member of.",
				)}
				actions={create}
			/>
			<Listing
				name={t("Mailboxes")}
				rows={mailboxes.data}
				failed={mailboxes.isError && t("The mailboxes could not be loaded.")}
				searchLabel={t("Search by address, name or owner")}
				text={(mailbox) => `${mailbox.address} ${mailbox.name} ${mailbox.owners.join(" ")}`}
				keyOf={(mailbox) => mailbox.address}
				choices={[
					{
						key: "you",
						label: t("Your membership"),
						all: t("Yours and others"),
						options: [
							{ value: "in", label: t("You are a member") },
							{ value: "out", label: t("Not a member") },
						],
					},
					{
						key: "owner",
						label: t("Owners"),
						all: t("Any owner"),
						options: [{ value: "none", label: t("Without an owner") }],
					},
				]}
				holds={(mailbox, key, value) =>
					key === "owner"
						? mailbox.owners.length === 0
						: (mailbox.role !== null) === (value === "in")
				}
				count={(all) => plural(all, "{count} mailbox", "{count} mailboxes")}
				columns={[
					{
						label: t("Mailbox"),
						className: "w-full max-w-0 sm:w-2/5",
						sort: (mailbox) => mailbox.address,
						cell: (mailbox) => (
							<>
								<Link
									to="/admin/mailboxes/$mailboxId"
									params={{ mailboxId: mailbox.address }}
									className="block truncate text-sm font-medium text-kumo-default underline"
								>
									{mailbox.address}
								</Link>
								<p className="m-0 truncate text-xs text-kumo-subtle">
									{mailbox.name}
									<span className="sm:hidden">
										{" · "}
										{plural(mailbox.members, "{count} member", "{count} members")}
									</span>
								</p>
								<p className="m-0 truncate text-xs text-kumo-subtle md:hidden">
									{t("owned by {owners}", { owners: mailbox.owners.join(", ") || t("nobody") })}
								</p>
							</>
						),
					},
					{
						label: t("Owners"),
						className: "hidden max-w-0 w-1/4 md:table-cell",
						sort: (mailbox) => mailbox.owners.join(", "),
						cell: (mailbox) =>
							mailbox.owners.length === 0 ? (
								<Badge variant="warning">{t("nobody")}</Badge>
							) : (
								<p className="m-0 truncate text-sm text-kumo-strong">{mailbox.owners.join(", ")}</p>
							),
					},
					{
						label: t("Members"),
						className: "hidden sm:table-cell",
						sort: (mailbox) => mailbox.members,
						cell: (mailbox) => <span className="text-sm text-kumo-subtle">{mailbox.members}</span>,
					},
					{
						label: t("You"),
						className: "hidden whitespace-nowrap sm:table-cell",
						sort: (mailbox) => mailbox.role ?? "",
						cell: (mailbox) => (
							<Badge variant="outline">
								{mailbox.role === null ? t("Not a member") : t(MAILBOX_ROLE[mailbox.role])}
							</Badge>
						),
					},
				]}
				menu={(mailbox) => {
					const params = { mailboxId: mailbox.address };
					return (
						<RowMenu of={mailbox.address}>
							<DropdownMenu.LinkItem
								icon={TrayIcon}
								render={<Link to="/admin/mailboxes/$mailboxId" params={params} />}
							>
								{t("Open")}
							</DropdownMenu.LinkItem>
							<DropdownMenu.LinkItem
								icon={UsersIcon}
								render={
									<Link
										to="/admin/mailboxes/$mailboxId"
										params={params}
										search={{ tab: "members" }}
									/>
								}
							>
								{t("Members")}
							</DropdownMenu.LinkItem>
							{mailbox.role !== null && (
								<DropdownMenu.LinkItem
									icon={EnvelopeSimpleIcon}
									render={<Link to="/mailbox/$mailboxId" params={params} />}
								>
									{t("Read its mail")}
								</DropdownMenu.LinkItem>
							)}
							<DropdownMenu.LinkItem
								icon={ListMagnifyingGlassIcon}
								render={<Link to="/admin/audit" search={{ mailbox: mailbox.address }} />}
							>
								{t("Audit log")}
							</DropdownMenu.LinkItem>
							<DropdownMenu.Item icon={CopyIcon} onClick={() => copy(mailbox.address)}>
								{t("Copy the address")}
							</DropdownMenu.Item>
						</RowMenu>
					);
				}}
				empty={
					<Empty
						size="sm"
						icon={<TrayIcon size={32} />}
						title={t("There are no mailboxes yet.")}
						contents={create}
					/>
				}
			/>
		</>
	);
}
