// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge, Banner, Button, DropdownMenu, LayerCard, Loader, Table } from "@cloudflare/kumo";
import { EnvelopeSimpleIcon, FunnelIcon, UserIcon } from "@phosphor-icons/react";
import { api, queryKeys } from "@podbay/mail/app";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AUDIT_KINDS, type AuditRow } from "shared/audit";
import { plural, t } from "~/i18n";
import { auditSentence, KIND_LABEL } from "~/lib/audit-words";
import { type AuditFilter, listPeople, readAuditLog } from "~/lib/session";
import { type FilterChoice, ListTools, NothingMatches, RowMenu, useFilters } from "./Listing";
import PageHead from "./PageHead";
import { PEOPLE } from "./PeoplePage";
import { useAdminTitle } from "./useAdminTitle";
import { moment } from "./words";

/**
 * The instance's audit log (#11): who did what to accounts, access and mailboxes, newest first,
 * filtered by who did it, which mailbox and which kind. The filters are in the address, so other
 * pages lead to the entries of one person or one mailbox, and a row's menu narrows to what it is
 * about. There is no search by words: the Worker has none, and one over the rows already loaded
 * would say "nothing" of a log it did not read. It only reads; the Worker answers each row as
 * its kind and its target, and never with a secret or a word of mail.
 */
export default function AuditPage() {
	useAdminTitle(t("Audit log"));
	const [{ actor, mailbox: named, action }, narrow] = useFilters();
	const { data: people = [] } = useQuery({ queryKey: PEOPLE, queryFn: listPeople });
	const registry = useQuery({ queryKey: queryKeys.registry, queryFn: api.listRegistry });
	const mailboxes = registry.data ?? [];
	// The page's own address names a mailbox by its id (ADR-0049), and the log by its address. One
	// that was deleted has entries and no id any more: its filter is its address.
	const mailbox = mailboxes.find((one) => one.id === named)?.address ?? named;
	const filter: AuditFilter = { actor, mailbox, action };
	const log = useInfiniteQuery({
		queryKey: ["audit", filter],
		queryFn: ({ pageParam }) =>
			readAuditLog(pageParam === null ? filter : { ...filter, before: pageParam }),
		initialPageParam: null as string | null,
		getNextPageParam: (last) => last.next,
		// An id is read as an address only once the list of mailboxes is here.
		enabled: named === undefined || !registry.isPending,
	});
	const idOf = (address: string) => mailboxes.find((one) => one.address === address)?.id;
	const rows = log.data?.pages.flatMap((page) => page.rows) ?? [];
	const boxes = mailboxes.map((one) => ({ label: one.address, value: one.id }));
	if (mailbox && !registry.isPending && idOf(mailbox) === undefined)
		boxes.push({ label: mailbox, value: mailbox });
	const choices: FilterChoice[] = [
		{
			key: "actor",
			label: t("Person"),
			all: t("Everyone"),
			options: people.map((person) => ({ label: person.email, value: person.id })),
		},
		{
			key: "mailbox",
			label: t("Mailbox"),
			all: t("Every mailbox"),
			options: boxes,
		},
		{
			key: "action",
			label: t("Kind"),
			all: t("Every kind"),
			options: AUDIT_KINDS.map((kind) => ({ label: t(KIND_LABEL[kind]), value: kind })),
		},
	];

	return (
		<>
			<PageHead
				crumbs={[{ label: t("Audit log") }]}
				title={t("Audit log")}
				description={t(
					"Who did what to accounts, access and mailboxes on this instance, newest first. It cannot be edited, and it holds no mail.",
				)}
			/>
			<ListTools
				choices={choices}
				count={
					log.data &&
					(log.hasNextPage
						? plural(rows.length, "The newest {count} entry", "The newest {count} entries")
						: plural(rows.length, "{count} entry", "{count} entries"))
				}
			/>
			{log.isPending ? (
				<div className="flex justify-center py-10">
					<Loader />
				</div>
			) : log.isError ? (
				<Banner variant="error" text={t("The audit log could not be loaded.")} />
			) : (
				<LayerCard className="p-0">
					{rows.length === 0 ? (
						<NothingMatches
							onClear={() => narrow({ actor: undefined, mailbox: undefined, action: undefined })}
						/>
					) : (
						<Table aria-label={t("Audit log")}>
							<Table.Header variant="compact">
								<Table.Row>
									<Table.Head>{t("What happened")}</Table.Head>
									<Table.Head className="hidden lg:table-cell">{t("Kind")}</Table.Head>
									{/* On a narrow screen the time is under the sentence, not in a column. */}
									<Table.Head className="hidden sm:table-cell">{t("When")}</Table.Head>
									<Table.Head className="w-0">
										<span className="sr-only">{t("Actions")}</span>
									</Table.Head>
								</Table.Row>
							</Table.Header>
							<Table.Body>
								{rows.map((row) => (
									<Entry key={row.id} row={row} narrow={narrow} idOf={idOf} />
								))}
							</Table.Body>
						</Table>
					)}
				</LayerCard>
			)}
			{log.hasNextPage && (
				<div className="mt-4 flex justify-center">
					<Button
						variant="secondary"
						loading={log.isFetchingNextPage}
						onClick={() => void log.fetchNextPage()}
					>
						{t("Show older entries")}
					</Button>
				</div>
			)}
		</>
	);
}

/** One entry of the log: its sentence, its kind, its time, and where it leads. */
function Entry({
	row,
	narrow,
	idOf,
}: {
	row: AuditRow;
	narrow: ReturnType<typeof useFilters>[1];
	/** The id of the mailbox at an address, which names its page; none once it was deleted. */
	idOf: (address: string) => string | undefined;
}) {
	const sentence = auditSentence(row);
	const target = row.target;
	const mailbox = target?.kind === "mailbox" ? target.address : null;
	const mailboxId = mailbox === null ? undefined : idOf(mailbox);
	const actor = row.actor;
	// The person it is about, when it is about one who still has an account.
	const person = target?.kind === "person" && target.person?.email ? target.person : null;
	const asManager = row.detail.asManager && (
		<Badge variant="secondary">{t("As instance manager")}</Badge>
	);
	return (
		<Table.Row>
			<Table.Cell className="w-full max-w-0">
				<p className="m-0 text-sm text-kumo-default whitespace-normal wrap-anywhere">{sentence}</p>
				<div className="mt-1 flex flex-wrap items-center gap-2 lg:hidden">
					<Badge variant="outline">{t(KIND_LABEL[row.action])}</Badge>
					{asManager}
					<span className="text-xs text-kumo-subtle sm:hidden">{moment(row.at)}</span>
				</div>
			</Table.Cell>
			<Table.Cell className="hidden whitespace-nowrap lg:table-cell">
				<div className="flex items-center gap-2">
					<Badge variant="outline">{t(KIND_LABEL[row.action])}</Badge>
					{asManager}
				</div>
			</Table.Cell>
			<Table.Cell className="hidden whitespace-nowrap text-sm text-kumo-subtle sm:table-cell">
				{moment(row.at)}
			</Table.Cell>
			<Table.Cell className="text-right">
				<RowMenu of={sentence}>
					{actor?.email && (
						<DropdownMenu.LinkItem
							icon={UserIcon}
							render={<Link to="/admin/people/$personId" params={{ personId: actor.id }} />}
						>
							{t("Open {name}", { name: actor.email })}
						</DropdownMenu.LinkItem>
					)}
					{person && person.id !== actor?.id && (
						<DropdownMenu.LinkItem
							icon={UserIcon}
							render={<Link to="/admin/people/$personId" params={{ personId: person.id }} />}
						>
							{t("Open {name}", { name: person.email ?? "" })}
						</DropdownMenu.LinkItem>
					)}
					{mailbox && mailboxId && (
						<DropdownMenu.LinkItem
							icon={EnvelopeSimpleIcon}
							render={<Link to="/admin/mailboxes/$mailboxId" params={{ mailboxId }} />}
						>
							{t("Open {name}", { name: mailbox })}
						</DropdownMenu.LinkItem>
					)}
					{(actor?.email || mailbox || person) && <DropdownMenu.Separator />}
					{actor && (
						<DropdownMenu.Item icon={FunnelIcon} onClick={() => narrow({ actor: actor.id })}>
							{t("Only what this person did")}
						</DropdownMenu.Item>
					)}
					{mailbox && (
						<DropdownMenu.Item
							icon={FunnelIcon}
							onClick={() => narrow({ mailbox: mailboxId ?? mailbox })}
						>
							{t("Only this mailbox")}
						</DropdownMenu.Item>
					)}
					<DropdownMenu.Item icon={FunnelIcon} onClick={() => narrow({ action: row.action })}>
						{t("Only this kind")}
					</DropdownMenu.Item>
				</RowMenu>
			</Table.Cell>
		</Table.Row>
	);
}
