// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge, Banner, Button, Loader, Table } from "@cloudflare/kumo";
import { KeyIcon } from "@phosphor-icons/react";
import CopyButton from "@podbay/ui/copy-button";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { m, t } from "~/i18n";
import { listMailboxesOf, listPeople, type Person, useMe } from "~/lib/session";
import Card, { Facts } from "./Card";
import { useDeeds } from "./deeds";
import PageHead from "./PageHead";
import { PEOPLE, RoleBadge } from "./PeoplePage";
import RecentEntries from "./RecentEntries";
import { useAdminTitle } from "./useAdminTitle";
import { canRecover, day, MAILBOX_ROLE } from "./words";

const ROLE_MEANS: Record<Person["role"], string> = {
	owner: m("Manages the instance, and invites administrators."),
	admin: m("Manages the instance: people, mailboxes and settings."),
	member: m("Uses the mailboxes they are a member of."),
};

/**
 * One person of the instance (#127): who they are, which mailboxes they are a member of and as
 * what, and what they did, from the audit log. The way back in for one who cannot sign in is
 * made here. Nothing here reads mail, and being on this page gives nobody a membership.
 */
export default function PersonPage() {
	const { personId = "" } = useParams({ strict: false });
	const { data: me } = useMe();
	const { recover } = useDeeds();
	const people = useQuery({ queryKey: PEOPLE, queryFn: listPeople });
	const person = people.data?.find((one) => one.id === personId);
	const mailboxes = useQuery({
		queryKey: ["people", personId, "mailboxes"],
		queryFn: () => listMailboxesOf(personId),
		enabled: person !== undefined,
	});
	const name = person?.name ?? t("Person");
	useAdminTitle(name, t("People"));
	if (!me) return null;
	const you = person?.id === me.user.id;

	return (
		<>
			<PageHead
				crumbs={[{ label: t("People"), to: "/admin/people" }, { label: name }]}
				title={name}
				description={person?.email}
				actions={
					person &&
					(you ? (
						<Link to="/account/security" className="text-sm text-kumo-default underline">
							{t("Sign-in and security")}
						</Link>
					) : (
						canRecover(me, person) && (
							<Button icon={<KeyIcon size={16} />} onClick={() => recover(person)}>
								{t("Create a recovery link")}
							</Button>
						)
					))
				}
			/>
			{people.isPending ? (
				<div className="flex justify-center py-10">
					<Loader />
				</div>
			) : !person ? (
				<Banner
					variant="error"
					text={
						people.isError
							? t("The list of people could not be loaded.")
							: t("There is no such person on this instance.")
					}
				/>
			) : (
				<div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
					<div className="space-y-4 max-lg:order-last">
						<Card title={t("Mailboxes")} flush>
							{mailboxes.isPending ? (
								<div className="flex justify-center py-6">
									<Loader />
								</div>
							) : mailboxes.isError || mailboxes.data.length === 0 ? (
								<p className="m-0 px-4 py-3 text-sm text-kumo-subtle">
									{mailboxes.isError
										? t("The mailboxes could not be loaded.")
										: t("They are not a member of any mailbox.")}
								</p>
							) : (
								<Table aria-label={t("Mailboxes")}>
									<Table.Header variant="compact">
										<Table.Row>
											<Table.Head>{t("Mailbox")}</Table.Head>
											<Table.Head>{t("Role")}</Table.Head>
											<Table.Head className="hidden sm:table-cell">{t("Since")}</Table.Head>
										</Table.Row>
									</Table.Header>
									<Table.Body>
										{mailboxes.data.map((mailbox) => (
											<Table.Row key={mailbox.address}>
												<Table.Cell className="w-full max-w-0 sm:w-3/5">
													<Link
														to="/admin/mailboxes/$mailboxId"
														params={{ mailboxId: mailbox.address }}
														className="block truncate text-sm text-kumo-default underline"
													>
														{mailbox.address}
													</Link>
													<p className="m-0 truncate text-xs text-kumo-subtle">{mailbox.name}</p>
												</Table.Cell>
												<Table.Cell>
													<Badge variant="outline">{t(MAILBOX_ROLE[mailbox.role])}</Badge>
												</Table.Cell>
												<Table.Cell className="hidden whitespace-nowrap text-sm text-kumo-subtle sm:table-cell">
													{day(mailbox.addedAt)}
												</Table.Cell>
											</Table.Row>
										))}
									</Table.Body>
								</Table>
							)}
						</Card>
						<RecentEntries
							title={t("What they did")}
							filter={{ actor: person.id }}
							none={t("The audit log has nothing they did.")}
						/>
					</div>
					<Card title={t("Account")} flush>
						<Facts
							of={[
								[t("Name"), person.name],
								[
									t("Address"),
									<span key="address" className="inline-flex items-center gap-1">
										{person.email}
										<CopyButton
											text={person.email}
											label={t("Copy the address")}
											copied={t("Copied!")}
										/>
									</span>,
								],
								[t("Role"), <RoleBadge key="role" role={person.role} />],
							]}
						/>
						<div className="grid gap-2 border-t border-kumo-line px-4 py-3 text-sm text-kumo-subtle">
							<p className="m-0">{t(ROLE_MEANS[person.role])}</p>
							<p className="m-0">
								{you
									? t("This is your own account. Someone else makes your recovery link.")
									: canRecover(me, person)
										? t("If they cannot sign in any more, make them a recovery link.")
										: t("Only an owner can make them a recovery link.")}
							</p>
						</div>
					</Card>
				</div>
			)}
		</>
	);
}
