// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Banner, Grid, LayerCard } from "@cloudflare/kumo";
import { LazyDailyChart } from "@podbay/ui/charts";
import Tile from "@podbay/ui/tile";
import { useQuery } from "@tanstack/react-query";
import { plural, t } from "../../i18n/index";
import { pointsOf, totalOf } from "../../lib/figures";
import { queryKeys } from "../../queries/keys";
import api from "../../services/api";
import StorageMeter from "../StorageMeter";

/**
 * A mailbox's own figures (ADR-0019, decisions 2 and 4), for its members: what arrived and what
 * was sent in the last thirty days, what waits to leave and the drafts marked not sent, as tiles,
 * then the same days as a chart. The Worker answers a member only; anyone else is told the
 * mailbox does not exist, and this says only that the figures could not be read.
 *
 * Shown on the mailbox's page in the administration area and in the mailbox's own settings.
 */
export default function MailboxFigures({ mailboxId }: { mailboxId: string }) {
	const figures = useQuery({
		queryKey: queryKeys.figures.mailbox(mailboxId),
		queryFn: () => api.getFigures(mailboxId),
	});
	if (figures.isError) {
		return <Banner variant="error" text={t("The figures of this mailbox could not be read.")} />;
	}
	const days = figures.data?.days ?? [];
	const arrived = figures.data ? totalOf(days, "arrived") : undefined;
	const sent = figures.data ? totalOf(days, "sent") : undefined;
	const automatic = totalOf(days, "automatic");
	return (
		<div className="space-y-4">
			<Grid variant="1-2-4up" gap="base">
				<Tile label={t("Received")} value={arrived} detail={t("In the last 30 days")} />
				<Tile
					label={t("Sent")}
					value={sent}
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
					value={figures.data?.waiting}
					detail={t("Now, in Scheduled")}
				/>
				<Tile label={t("Not sent")} value={figures.data?.notSent} detail={t("Now, drafts again")} />
			</Grid>
			{figures.data && (
				// How full the mailbox is joins its figures (ADR-0027, decision 10).
				<LayerCard>
					<LayerCard.Primary>
						<StorageMeter mailboxId={mailboxId} storage={figures.data.storage} detailed />
					</LayerCard.Primary>
				</LayerCard>
			)}
			{figures.data && (
				<LayerCard>
					<LayerCard.Secondary>
						<h3 className="m-0 text-sm font-medium text-kumo-strong">
							{t("Received and sent, by day (UTC)")}
						</h3>
					</LayerCard.Secondary>
					<LayerCard.Primary>
						<LazyDailyChart
							label={t("Messages received and sent each day of the last 30 days")}
							series={[
								{ name: t("Received"), points: pointsOf(days, "arrived") },
								{ name: t("Sent"), points: pointsOf(days, "sent") },
							]}
						/>
					</LayerCard.Primary>
				</LayerCard>
			)}
		</div>
	);
}
