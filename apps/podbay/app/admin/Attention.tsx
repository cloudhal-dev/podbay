// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Loader } from "@cloudflare/kumo";
import {
	CheckCircleIcon,
	EnvelopeOpenIcon,
	EnvelopeSimpleIcon,
	GearSixIcon,
	type Icon,
	ShieldWarningIcon,
	WarningIcon,
} from "@phosphor-icons/react";
import { api, queryKeys, useStorageLimit } from "@podbay/mail/app";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { plural, t } from "~/i18n";
import { listInvitations, useMe } from "~/lib/session";
import Card from "./Card";
import { INVITATIONS } from "./InvitePerson";
import { day } from "./words";

interface Matter {
	icon: Icon;
	/** Something is at risk while it stands, not only undone. */
	urgent?: boolean;
	words: string;
	to: string;
	search?: Record<string, string>;
	/** What pressing the link does. */
	link: string;
}

/**
 * What needs someone who manages the instance (#127), the first thing on the Overview: only
 * facts the area reads anyway, each with the way to where it is settled. When there is nothing
 * it says so in one line; when a list could not be read, that is said instead.
 */
export default function Attention() {
	const { data: me } = useMe();
	const mailboxes = useQuery({ queryKey: queryKeys.registry, queryFn: api.listRegistry });
	const invitations = useQuery({ queryKey: INVITATIONS, queryFn: listInvitations });
	const limit = useStorageLimit();

	const matters: Matter[] = [];
	const grace = me?.security.required ? me.security.graceUntil : null;
	if (grace) {
		matters.push({
			icon: ShieldWarningIcon,
			urgent: true,
			words: t(
				"Set up your authenticator app by {date}: whoever manages the instance must have one.",
				{ date: day(grace) },
			),
			to: "/account/security",
			link: t("Set it up"),
		});
	}
	const ownerless = (mailboxes.data ?? []).filter((one) => one.owners.length === 0);
	const without = ownerless.length;
	if (without > 0) {
		matters.push({
			icon: EnvelopeSimpleIcon,
			urgent: true,
			words:
				without === 1
					? t("{mailbox} has no owner: nobody manages its settings.", {
							mailbox: ownerless[0]?.address ?? "",
						})
					: plural(
							without,
							"{count} mailbox has no owner: nobody manages its settings.",
							"{count} mailboxes have no owner: nobody manages their settings.",
						),
			to: "/admin/mailboxes",
			search: { owner: "none" },
			link: t("See mailboxes"),
		});
	}
	if (limit.data?.assumed) {
		matters.push({
			icon: GearSixIcon,
			words: t("No plan was chosen yet: every mailbox is weighed against 1 GB."),
			to: "/admin/settings",
			link: t("Choose the plan"),
		});
	}
	const waiting = (invitations.data ?? [])
		.filter((one) => one.state === "pending")
		.sort((one, other) => one.expiresAt.localeCompare(other.expiresAt));
	const first = waiting[0];
	const waits = waiting.length;
	if (first) {
		matters.push({
			icon: EnvelopeOpenIcon,
			words: plural(
				waits,
				"The invitation of {email} waits to be used, until {date}.",
				"{count} invitations wait to be used. The first runs out on {date}.",
				{ email: first.email, date: day(first.expiresAt) },
			),
			to: "/admin/invitations",
			search: { state: "pending" },
			link: t("See invitations"),
		});
	}

	const pending = mailboxes.isPending || invitations.isPending || limit.isPending;
	const failed = mailboxes.isError || invitations.isError || limit.isError;
	return (
		<Card title={t("Needs attention")} flush>
			{pending ? (
				<div className="flex justify-center py-3">
					<Loader />
				</div>
			) : (
				<ul className="m-0 list-none divide-y divide-kumo-line p-0">
					{matters.map(({ icon: Mark, ...matter }) => (
						<li key={matter.words} className="flex items-start gap-3 px-4 py-2.5 text-sm">
							<Mark
								size={18}
								aria-hidden="true"
								className={`mt-0.5 shrink-0 ${matter.urgent ? "text-kumo-warning" : "text-kumo-subtle"}`}
							/>
							<span className="min-w-0 flex-1 text-kumo-default wrap-anywhere">{matter.words}</span>
							<Link
								to={matter.to}
								search={matter.search}
								className="shrink-0 text-kumo-default underline"
							>
								{matter.link}
							</Link>
						</li>
					))}
					{(failed || matters.length === 0) && (
						<li className="flex items-center gap-3 px-4 py-2.5 text-sm text-kumo-subtle">
							{failed ? (
								<WarningIcon size={18} aria-hidden="true" className="shrink-0" />
							) : (
								<CheckCircleIcon
									size={18}
									aria-hidden="true"
									className="shrink-0 text-kumo-success"
								/>
							)}
							{failed
								? t("Not everything could be read, so something may be missing here.")
								: t("Nothing needs you now.")}
						</li>
					)}
				</ul>
			)}
		</Card>
	);
}
