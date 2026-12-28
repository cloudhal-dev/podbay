// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Loader, Text } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { t } from "~/i18n";
import { auditSentence } from "~/lib/audit-words";
import { type AuditFilter, readAuditLog } from "~/lib/session";
import Card from "./Card";
import { moment } from "./words";

/**
 * The newest entries of the audit log about one thing (a person, a mailbox) or about the whole
 * instance, in the log's own sentences, with the way to all of them.
 */
export default function RecentEntries({
	title,
	filter = {},
	page = filter,
	none,
}: {
	title: string;
	filter?: Pick<AuditFilter, "actor" | "mailbox">;
	/** The same filter as the log's own page writes it: a mailbox by its id (ADR-0049). */
	page?: Pick<AuditFilter, "actor" | "mailbox">;
	/** What to say when there is nothing. */
	none: string;
}) {
	const log = useQuery({
		queryKey: ["audit", "recent", filter],
		queryFn: () => readAuditLog({ ...filter, limit: 8 }),
	});
	return (
		<Card
			title={title}
			action={
				<Link to="/admin/audit" search={page} className="text-sm text-kumo-default underline">
					{t("Audit log")}
				</Link>
			}
			flush
		>
			{log.isPending ? (
				<div className="flex justify-center py-6">
					<Loader />
				</div>
			) : log.isError || log.data.rows.length === 0 ? (
				<p className="m-0 px-4 py-3 text-sm text-kumo-subtle">
					{log.isError ? t("The audit log could not be loaded.") : none}
				</p>
			) : (
				<ul className="m-0 list-none divide-y divide-kumo-line p-0">
					{log.data.rows.map((row) => (
						<li key={row.id} className="px-4 py-2.5">
							<p className="m-0 text-sm text-kumo-default wrap-anywhere">{auditSentence(row)}</p>
							<Text variant="secondary" size="xs">
								{moment(row.at)}
							</Text>
						</li>
					))}
				</ul>
			)}
		</Card>
	);
}
