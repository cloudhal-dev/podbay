// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge, Banner, Button, Empty, Loader, Select, Table } from "@cloudflare/kumo";
import { ListMagnifyingGlassIcon } from "@phosphor-icons/react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AUDIT_KINDS } from "shared/audit";
import { dateLanguage, t } from "~/i18n";
import { auditSentence, KIND_LABEL } from "~/lib/audit-words";
import { type AuditFilter, listPeople, readAuditLog } from "~/lib/session";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import Card from "./Card";
import PageHead from "./PageHead";
import { useAdminTitle } from "./useAdminTitle";

/** The value of a filter that filters nothing. */
const ALL = "all";
const when = (value: string) =>
	new Date(value).toLocaleString(dateLanguage(), { dateStyle: "medium", timeStyle: "short" });

/**
 * The instance's audit log (#11): who did what to accounts, access and mailboxes, newest first,
 * filtered by who did it, which mailbox and which kind. It only reads; the Worker answers each
 * row as its kind and its target, and never with a secret or a word of mail.
 */
export default function AuditPage() {
	useAdminTitle(t("Audit log"));
	const [actor, setActor] = useState(ALL);
	const [mailbox, setMailbox] = useState(ALL);
	const [action, setAction] = useState(ALL);
	const filter: AuditFilter = {
		...(actor === ALL ? {} : { actor }),
		...(mailbox === ALL ? {} : { mailbox }),
		...(action === ALL ? {} : { action }),
	};
	const log = useInfiniteQuery({
		queryKey: ["audit", filter],
		queryFn: ({ pageParam }) =>
			readAuditLog(pageParam === null ? filter : { ...filter, before: pageParam }),
		initialPageParam: null as string | null,
		getNextPageParam: (last) => last.next,
	});
	const { data: people = [] } = useQuery({ queryKey: ["people"], queryFn: listPeople });
	const { data: mailboxes = [] } = useQuery({
		queryKey: queryKeys.registry,
		queryFn: api.listRegistry,
	});
	const rows = log.data?.pages.flatMap((page) => page.rows) ?? [];

	return (
		<>
			<PageHead
				crumbs={[{ label: t("Audit log") }]}
				title={t("Audit log")}
				description={t(
					"Who did what to accounts, access and mailboxes on this instance, newest first. It cannot be edited, and it holds no mail.",
				)}
			/>
			<Card title={t("Entries")}>
				<div className="mb-4 grid gap-3 sm:grid-cols-3">
					<Select
						label={t("Person")}
						value={actor}
						onValueChange={(value) => setActor(String(value ?? ALL))}
						items={[
							{ label: t("Everyone"), value: ALL },
							...people.map((person) => ({ label: person.email, value: person.id })),
						]}
					/>
					<Select
						label={t("Mailbox")}
						value={mailbox}
						onValueChange={(value) => setMailbox(String(value ?? ALL))}
						items={[
							{ label: t("Every mailbox"), value: ALL },
							...mailboxes.map((one) => ({ label: one.address, value: one.address })),
						]}
					/>
					<Select
						label={t("Kind")}
						value={action}
						onValueChange={(value) => setAction(String(value ?? ALL))}
						items={[
							{ label: t("Every kind"), value: ALL },
							...AUDIT_KINDS.map((kind) => ({ label: t(KIND_LABEL[kind]), value: kind })),
						]}
					/>
				</div>
				{log.isPending ? (
					<div className="flex justify-center py-6">
						<Loader />
					</div>
				) : log.isError ? (
					<Banner variant="error" text={t("The audit log could not be loaded.")} />
				) : rows.length === 0 ? (
					<Empty
						size="sm"
						icon={<ListMagnifyingGlassIcon size={32} />}
						title={t("Nothing in the log matches.")}
					/>
				) : (
					<>
						<div className="overflow-hidden rounded-lg border border-kumo-line">
							<Table aria-label={t("Audit log")}>
								<Table.Header>
									<Table.Row>
										<Table.Head>{t("What happened")}</Table.Head>
										{/* On a narrow screen the time is under the sentence, not in a column. */}
										<Table.Head className="hidden sm:table-cell">{t("When")}</Table.Head>
									</Table.Row>
								</Table.Header>
								<Table.Body>
									{rows.map((row) => (
										<Table.Row key={row.id}>
											<Table.Cell className="max-w-0">
												<p className="m-0 break-words whitespace-normal text-sm text-kumo-default">
													{auditSentence(row)}
												</p>
												<div className="mt-1 flex flex-wrap items-center gap-2">
													<Badge variant="outline">{t(KIND_LABEL[row.action])}</Badge>
													{row.detail.asManager && (
														<Badge variant="secondary">{t("As instance manager")}</Badge>
													)}
													<span className="text-xs text-kumo-subtle sm:hidden">{when(row.at)}</span>
												</div>
											</Table.Cell>
											<Table.Cell className="hidden whitespace-nowrap text-sm text-kumo-subtle sm:table-cell">
												{when(row.at)}
											</Table.Cell>
										</Table.Row>
									))}
								</Table.Body>
							</Table>
						</div>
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
				)}
			</Card>
		</>
	);
}
