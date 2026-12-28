// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Empty, Grid } from "@cloudflare/kumo";
import { PlusIcon, UserPlusIcon } from "@phosphor-icons/react";
import {
	api,
	mailboxesToSum,
	pointsOf,
	queryKeys,
	SUM_BOUND,
	sumFigures,
	totalOf,
} from "@podbay/mail/app";
import { LazyDailyChart } from "@podbay/ui/charts";
import Tile from "@podbay/ui/tile";
import { useQueries, useQuery } from "@tanstack/react-query";
import { type ActivityDay, isCountedKind } from "shared/figures";
import { plural, t } from "~/i18n";
import { activityByKind, activityPoints } from "~/lib/activity";
import { KIND_LABEL } from "~/lib/audit-words";
import { readInstanceFigures } from "~/lib/session";
import Attention from "./Attention";
import Card from "./Card";
import { useDeeds } from "./deeds";
import Figure from "./Figure";
import PageHead from "./PageHead";
import RecentEntries from "./RecentEntries";
import { useAdminTitle } from "./useAdminTitle";

/**
 * The Overview (#127, ADR-0019): what needs someone who manages the instance first, then the
 * instance at a glance. Its figures come from the accounts database through
 * `GET /api/v1/instance/figures`: how many people, mailboxes and invitations waiting, and the
 * instance's activity, the audit log's entries about the instance by kind and day; never mail,
 * and nothing by mailbox. The mail of the viewer's own mailboxes is summed here, in the browser,
 * from each mailbox's own figures, asked one mailbox at a time and only of the mailboxes the
 * viewer is a member of, at most twenty.
 */
export default function OverviewPage() {
	useAdminTitle(t("Overview"));
	const { invite, createMailbox } = useDeeds();
	const figures = useQuery({ queryKey: queryKeys.figures.instance, queryFn: readInstanceFigures });
	const mailboxes = useQuery({ queryKey: queryKeys.registry, queryFn: api.listRegistry });
	const people = figures.data?.people;
	// Each count in a variable of its own: the words check reads what `plural` is given only when
	// its first argument is plain.
	const owners = people?.owner ?? 0;
	const admins = people?.admin ?? 0;
	const members = people?.member ?? 0;
	const yours = (mailboxes.data ?? []).filter((one) => one.role !== null).length;

	return (
		<>
			<PageHead
				crumbs={[{ label: t("Overview") }]}
				title={t("Overview")}
				description={t("The instance at a glance, and what waits for you.")}
				actions={
					<>
						{createMailbox && (
							<Button icon={<PlusIcon size={16} />} onClick={createMailbox}>
								{t("New Mailbox")}
							</Button>
						)}
						<Button variant="primary" icon={<UserPlusIcon size={16} />} onClick={() => invite()}>
							{t("Invite a person")}
						</Button>
					</>
				}
			/>
			<div className="space-y-4">
				<Attention />
				<Grid variant="3up" gap="sm">
					<Figure
						label={t("People")}
						value={people ? owners + admins + members : undefined}
						detail={
							people &&
							[
								plural(owners, "{count} owner", "{count} owners"),
								plural(admins, "{count} administrator", "{count} administrators"),
								plural(members, "{count} member", "{count} members"),
							].join(" · ")
						}
						to="/admin/people"
						linkLabel={t("See people")}
					/>
					<Figure
						label={t("Mailboxes")}
						value={figures.data?.mailboxes}
						detail={
							mailboxes.data &&
							plural(yours, "you are a member of {count}", "you are a member of {count}")
						}
						to="/admin/mailboxes"
						linkLabel={t("See mailboxes")}
					/>
					<Figure
						label={t("Invitations waiting")}
						value={figures.data?.invitationsWaiting}
						detail={t("Links not used yet")}
						to="/admin/invitations"
						linkLabel={t("See invitations")}
					/>
				</Grid>
				<InstanceActivity activity={figures.data?.activity} failed={figures.isError} />
				<YourMail mailboxes={mailboxes.data} />
				<RecentEntries title={t("Newest entries")} none={t("Nothing has changed yet.")} />
			</div>
		</>
	);
}

/**
 * The instance's activity of the last thirty days: the entries about the instance (people,
 * invitations, memberships, keys, recovery, mailboxes made and deleted), by day as a chart and
 * by kind as a list, each kind in the app's own words. Nothing says who did what.
 */
function InstanceActivity({
	activity,
	failed,
}: {
	activity: readonly ActivityDay[] | undefined;
	failed: boolean;
}) {
	const kinds = activity ? activityByKind(activity) : [];
	return (
		<Card
			title={t("Activity of the instance")}
			description={t(
				"Changes to people, invitations, members, keys, recovery links and mailboxes in the last 30 days, by day (UTC). What is done inside a mailbox is not counted here.",
			)}
		>
			{failed ? (
				<p className="m-0 text-sm text-kumo-subtle" role="alert">
					{t("The figures of the instance could not be read.")}
				</p>
			) : activity === undefined ? null : (
				<Grid variant="2-1" gap="base" className="items-start">
					<LazyDailyChart
						label={t("Changes to the instance each day of the last 30 days")}
						type="bar"
						height={170}
						series={[{ name: t("Changes"), points: activityPoints(activity) }]}
					/>
					{kinds.length === 0 ? (
						<Empty size="sm" title={t("Nothing changed in the last 30 days.")} />
					) : (
						<ul className="m-0 list-none space-y-1 p-0 text-sm">
							{kinds.map(([kind, count]) => (
								<li key={kind} className="flex items-center justify-between gap-3">
									<span className="min-w-0 text-kumo-default">
										{isCountedKind(kind) ? t(KIND_LABEL[kind]) : null}
									</span>
									<span className="shrink-0 font-medium text-kumo-default">{count}</span>
								</li>
							))}
						</ul>
					)}
				</Grid>
			)}
		</Card>
	);
}

/**
 * The mail of the viewer's own mailboxes, summed in the browser from each one's figures (ADR-0019,
 * decision 3). Only the mailboxes the viewer is a member of are asked; past twenty nothing is
 * summed, and each mailbox's figures stay on its own page.
 */
function YourMail({
	mailboxes,
}: {
	mailboxes: readonly { address: string; role: string | null }[] | undefined;
}) {
	const { addresses, over } = mailboxesToSum(mailboxes ?? []);
	const answers = useQueries({
		queries: addresses.map((address) => ({
			queryKey: queryKeys.figures.mailbox(address),
			queryFn: () => api.getFigures(address),
		})),
	});
	const read = answers.flatMap((one) => (one.data ? [one.data] : []));
	const done = answers.every((one) => !one.isPending);
	const failed = answers.filter((one) => one.isError).length;
	const sum = done ? sumFigures(read) : null;
	const days = sum?.days ?? [];
	const automatic = totalOf(days, "automatic");
	return (
		<Card
			title={t("Mail of your mailboxes")}
			description={t(
				"Only the mailboxes you are a member of, in the last 30 days, by day (UTC). A mailbox you manage but are not a member of is not counted.",
			)}
		>
			{mailboxes === undefined ? null : over ? (
				<p className="m-0 text-sm text-kumo-subtle">
					{plural(
						SUM_BOUND,
						"You are a member of more than {count} mailbox. Each one's figures are on its own page.",
						"You are a member of more than {count} mailboxes. Each one's figures are on its own page.",
					)}
				</p>
			) : addresses.length === 0 ? (
				<Empty size="sm" title={t("You are not a member of any mailbox.")} />
			) : (
				<div className="space-y-4">
					<Grid variant="1-2-4up" gap="base">
						<Tile
							label={t("Received")}
							value={sum ? totalOf(days, "arrived") : undefined}
							detail={t("In the last 30 days")}
						/>
						<Tile
							label={t("Sent")}
							value={sum ? totalOf(days, "sent") : undefined}
							detail={
								automatic > 0
									? plural(
											automatic,
											"In the last 30 days, {count} of them an automatic reply",
											"In the last 30 days, {count} of them automatic replies",
										)
									: t("In the last 30 days")
							}
						/>
						<Tile
							label={t("Waiting to be sent")}
							value={sum?.waiting}
							detail={t("Now, in Scheduled")}
						/>
						<Tile label={t("Not sent")} value={sum?.notSent} detail={t("Now, drafts again")} />
					</Grid>
					{failed > 0 && (
						<p className="m-0 text-sm text-kumo-subtle" role="alert">
							{plural(
								failed,
								"The figures of {count} mailbox could not be read and are not in the sum.",
								"The figures of {count} mailboxes could not be read and are not in the sum.",
							)}
						</p>
					)}
					{sum && (
						<LazyDailyChart
							label={t("Messages received and sent each day of the last 30 days")}
							series={[
								{ name: t("Received"), points: pointsOf(days, "arrived") },
								{ name: t("Sent"), points: pointsOf(days, "sent") },
							]}
						/>
					)}
				</div>
			)}
		</Card>
	);
}
