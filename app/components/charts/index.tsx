// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A chart of figures by day, loaded only when it is shown (ADR-0019, decision 6). The module that
 * draws it, and the library under it, are fetched by the lazy import below and by nothing else, so the
 * screens where mail is read and written carry none of it (`pnpm static charts`; the build is
 * held by `node scripts/budgets.ts`). Only the screens of decision 4 use this.
 *
 * The figures are on the screen as numbers before the chart is: a chart only shows them again.
 */
import { Loader } from "@cloudflare/kumo";
import { lazy, Suspense } from "react";
import type { DailySeries } from "~/lib/figures";

const DailyChart = lazy(() => import("./DailyChart"));

export function LazyDailyChart({
	label,
	series,
	type,
	height = 220,
}: {
	/** What the chart shows, for those who cannot see it. */
	label: string;
	series: readonly DailySeries[];
	type?: "bar" | "line";
	height?: number;
}) {
	return (
		<figure aria-label={label} className="m-0 min-w-0">
			<Suspense
				fallback={
					<div className="flex items-center justify-center" style={{ height }}>
						<Loader />
					</div>
				}
			>
				<DailyChart series={series} type={type} height={height} />
			</Suspense>
		</figure>
	);
}
