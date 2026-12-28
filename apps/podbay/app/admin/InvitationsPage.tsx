// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge, Button, DropdownMenu, Empty, useKumoToastManager } from "@cloudflare/kumo";
import {
	CopyIcon,
	EnvelopeOpenIcon,
	ProhibitIcon,
	UserIcon,
	UserPlusIcon,
} from "@phosphor-icons/react";
import { useConfirm } from "@podbay/ui/confirm";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { plural, t } from "~/i18n";
import { type Invitation, listInvitations, listPeople, withdrawInvitation } from "~/lib/session";
import { useDeeds } from "./deeds";
import { INVITATIONS } from "./InvitePerson";
import Listing, { RowMenu } from "./Listing";
import PageHead from "./PageHead";
import { PEOPLE, useCopyAddress } from "./PeoplePage";
import { useAdminTitle } from "./useAdminTitle";
import { day, INSTANCE_ROLE, INVITATION_STATE } from "./words";

const STATES = ["pending", "accepted", "revoked", "expired"] as const;

/**
 * The invitations of the instance (#127), newest first, with their state. One that waits can be
 * withdrawn: its link stops working. One that ran out or was withdrawn can be made again, as a
 * new link. The link itself is never shown again; it was shown once, to the person who made it.
 */
export default function InvitationsPage() {
	useAdminTitle(t("Invitations"));
	const queryClient = useQueryClient();
	const toasts = useKumoToastManager();
	const confirm = useConfirm();
	const copy = useCopyAddress();
	const { invite } = useDeeds();
	const invitations = useQuery({ queryKey: INVITATIONS, queryFn: listInvitations });
	const { data: people = [] } = useQuery({ queryKey: PEOPLE, queryFn: listPeople });

	async function withdraw(invitation: Invitation) {
		const yes = await confirm({
			title: t("Withdraw the invitation?"),
			body: t("The link sent to {email} stops working. You can invite them again.", {
				email: invitation.email,
			}),
			action: t("Withdraw"),
			destructive: true,
		});
		if (!yes) return;
		try {
			await withdrawInvitation(invitation.id);
			toasts.add({ title: t("The invitation is withdrawn") });
		} catch {
			toasts.add({ title: t("The invitation could not be withdrawn"), variant: "error" });
		} finally {
			void queryClient.invalidateQueries({ queryKey: INVITATIONS });
		}
	}

	const state = ({ state }: Invitation) => (
		<Badge variant={state === "pending" ? "info" : "outline"}>{t(INVITATION_STATE[state])}</Badge>
	);

	return (
		<>
			<PageHead
				crumbs={[{ label: t("Invitations") }]}
				title={t("Invitations")}
				description={t("Each invitation is a link that works once, until the date beside it.")}
				actions={
					<Button variant="primary" icon={<UserPlusIcon size={16} />} onClick={() => invite()}>
						{t("Invite a person")}
					</Button>
				}
			/>
			<Listing
				name={t("Invitations")}
				rows={invitations.data}
				failed={invitations.isError && t("The invitations could not be loaded.")}
				searchLabel={t("Search by address")}
				text={(invitation) => invitation.email}
				keyOf={(invitation) => invitation.id}
				choices={[
					{
						key: "state",
						label: t("State"),
						all: t("Every state"),
						options: STATES.map((one) => ({ value: one, label: t(INVITATION_STATE[one]) })),
					},
					{
						key: "role",
						label: t("Role"),
						all: t("Every role"),
						options: (["admin", "member"] as const).map((role) => ({
							value: role,
							label: t(INSTANCE_ROLE[role]),
						})),
					},
				]}
				holds={(invitation, key, value) =>
					(key === "state" ? invitation.state : invitation.role) === value
				}
				count={(all) => plural(all, "{count} invitation", "{count} invitations")}
				columns={[
					{
						label: t("Invited"),
						className: "w-full max-w-0 sm:w-2/5",
						sort: (invitation) => invitation.email,
						cell: (invitation) => (
							<>
								<p className="m-0 truncate text-sm text-kumo-default">{invitation.email}</p>
								<div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-kumo-subtle md:hidden">
									<span className="sm:hidden">{state(invitation)}</span>
									{t("until {date}", { date: day(invitation.expiresAt) })}
								</div>
							</>
						),
					},
					{
						label: t("State"),
						className: "hidden sm:table-cell",
						sort: (invitation) => STATES.indexOf(invitation.state),
						cell: state,
					},
					{
						label: t("Role"),
						className: "hidden md:table-cell",
						sort: (invitation) => invitation.role,
						cell: (invitation) => (
							<span className="text-sm text-kumo-subtle">{t(INSTANCE_ROLE[invitation.role])}</span>
						),
					},
					{
						label: t("Works until"),
						className: "hidden whitespace-nowrap md:table-cell",
						sort: (invitation) => invitation.expiresAt,
						cell: (invitation) => (
							<span className="text-sm text-kumo-subtle">{day(invitation.expiresAt)}</span>
						),
					},
				]}
				menu={(invitation) => {
					const joined = people.find((person) => person.email === invitation.email);
					return (
						<RowMenu of={invitation.email}>
							{joined && (
								<DropdownMenu.LinkItem
									icon={UserIcon}
									render={<Link to="/admin/people/$personId" params={{ personId: joined.id }} />}
								>
									{t("Open")}
								</DropdownMenu.LinkItem>
							)}
							<DropdownMenu.Item icon={CopyIcon} onClick={() => copy(invitation.email)}>
								{t("Copy the address")}
							</DropdownMenu.Item>
							{invitation.state === "pending" ? (
								<DropdownMenu.Item
									icon={ProhibitIcon}
									variant="danger"
									onClick={() => void withdraw(invitation)}
								>
									{t("Withdraw")}
								</DropdownMenu.Item>
							) : (
								!joined && (
									<DropdownMenu.Item icon={UserPlusIcon} onClick={() => invite(invitation)}>
										{t("Invite again")}
									</DropdownMenu.Item>
								)
							)}
						</RowMenu>
					);
				}}
				empty={
					<Empty
						size="sm"
						icon={<EnvelopeOpenIcon size={32} />}
						title={t("No one has been invited yet.")}
						contents={
							<Button size="sm" onClick={() => invite()}>
								{t("Invite a person")}
							</Button>
						}
					/>
				}
			/>
		</>
	);
}
