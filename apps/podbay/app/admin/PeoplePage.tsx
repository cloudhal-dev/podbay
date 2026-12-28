// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge, Button, DropdownMenu, useKumoToastManager } from "@cloudflare/kumo";
import {
	CopyIcon,
	KeyIcon,
	ListMagnifyingGlassIcon,
	UserIcon,
	UserPlusIcon,
} from "@phosphor-icons/react";
import { api, queryKeys } from "@podbay/mail/app";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { plural, t } from "~/i18n";
import { listPeople, type Person, useMe } from "~/lib/session";
import { useDeeds } from "./deeds";
import Listing, { RowMenu } from "./Listing";
import PageHead from "./PageHead";
import { useAdminTitle } from "./useAdminTitle";
import { canRecover, INSTANCE_ROLE } from "./words";

/** The query of everyone on the instance. */
export const PEOPLE = ["people"] as const;

/** A role on the instance, as a label. */
export function RoleBadge({ role }: { role: Person["role"] }) {
	return <Badge variant="outline">{t(INSTANCE_ROLE[role])}</Badge>;
}

/** Copies an address and says so. */
export function useCopyAddress() {
	const toasts = useKumoToastManager();
	return (address: string) =>
		void navigator.clipboard.writeText(address).then(
			() => toasts.add({ title: t("Address copied") }),
			() => toasts.add({ title: t("The address could not be copied"), variant: "error" }),
		);
}

/**
 * People (#127): everyone with an account on the instance. Each has a page of their own, with the
 * mailboxes they are a member of; a row's menu makes a recovery link for one who cannot sign in.
 */
export default function PeoplePage() {
	useAdminTitle(t("People"));
	const { data: me } = useMe();
	const { invite, recover } = useDeeds();
	const copy = useCopyAddress();
	const people = useQuery({ queryKey: PEOPLE, queryFn: listPeople });
	const { data: mailboxes = [] } = useQuery({
		queryKey: queryKeys.registry,
		queryFn: api.listRegistry,
	});
	const owns = (person: Person) =>
		mailboxes.filter((mailbox) => mailbox.owners.includes(person.email)).length;
	if (!me) return null;
	return (
		<>
			<PageHead
				crumbs={[{ label: t("People") }]}
				title={t("People")}
				description={t("Everyone with an account on this instance.")}
				actions={
					<Button variant="primary" icon={<UserPlusIcon size={16} />} onClick={() => invite()}>
						{t("Invite a person")}
					</Button>
				}
			/>
			<Listing
				name={t("People")}
				rows={people.data}
				failed={people.isError && t("The list of people could not be loaded.")}
				searchLabel={t("Search by name or address")}
				text={(person) => `${person.name} ${person.email}`}
				keyOf={(person) => person.id}
				choices={[
					{
						key: "role",
						label: t("Role"),
						all: t("Every role"),
						options: (["owner", "admin", "member"] as const).map((role) => ({
							value: role,
							label: t(INSTANCE_ROLE[role]),
						})),
					},
				]}
				holds={(person, _key, value) => person.role === value}
				count={(all) => plural(all, "{count} person", "{count} people")}
				columns={[
					{
						label: t("Person"),
						className: "w-full max-w-0 sm:w-1/2",
						sort: (person) => person.name,
						cell: (person) => (
							<>
								<p className="m-0 truncate text-sm">
									<Link
										to="/admin/people/$personId"
										params={{ personId: person.id }}
										className="font-medium text-kumo-default underline"
									>
										{person.name}
									</Link>
									{person.id === me.user.id && (
										<span className="text-kumo-subtle">{t(" (you)")}</span>
									)}
								</p>
								<p className="m-0 truncate text-xs text-kumo-subtle">{person.email}</p>
								<div className="mt-1 sm:hidden">
									<RoleBadge role={person.role} />
								</div>
							</>
						),
					},
					{
						label: t("Role"),
						className: "hidden sm:table-cell",
						sort: (person) => ["owner", "admin", "member"].indexOf(person.role),
						cell: (person) => <RoleBadge role={person.role} />,
					},
					{
						label: t("Mailboxes they own"),
						className: "hidden md:table-cell",
						sort: owns,
						cell: (person) => <span className="text-sm text-kumo-subtle">{owns(person)}</span>,
					},
				]}
				menu={(person) => (
					<RowMenu of={person.email}>
						<DropdownMenu.LinkItem
							icon={UserIcon}
							render={<Link to="/admin/people/$personId" params={{ personId: person.id }} />}
						>
							{t("Open")}
						</DropdownMenu.LinkItem>
						<DropdownMenu.LinkItem
							icon={ListMagnifyingGlassIcon}
							render={<Link to="/admin/audit" search={{ actor: person.id }} />}
						>
							{t("Audit log")}
						</DropdownMenu.LinkItem>
						<DropdownMenu.Item icon={CopyIcon} onClick={() => copy(person.email)}>
							{t("Copy the address")}
						</DropdownMenu.Item>
						{canRecover(me, person) && (
							<>
								<DropdownMenu.Separator />
								<DropdownMenu.Item icon={KeyIcon} onClick={() => recover(person)}>
									{t("Create a recovery link")}
								</DropdownMenu.Item>
							</>
						)}
					</RowMenu>
				)}
			/>
		</>
	);
}
