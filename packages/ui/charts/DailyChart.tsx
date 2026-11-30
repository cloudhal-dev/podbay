// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The one module that draws a chart (ADR-0019, decision 6), and the only one that imports
 * `echarts` and Kumo's chart entry (`pnpm static charts`). It is loaded lazily, from
 * `./index.tsx` alone, so the library is a chunk of its own that the mail screens never fetch.
 *
 * - The modules registered are the record's and no others: the line and bar charts, the grid,
 *   the tooltip, the brush and the toolbox the brush needs (none of its features is configured
 *   or shown), and the canvas renderer. No map, no SVG renderer, no legend: no chart here drives
 *   its series from outside.
 * - The chart is Kumo's `TimeseriesChart`, which hides echarts' own HTML tooltip and draws its
 *   tooltip in React, so every name reaches the screen as text. No formatter here writes HTML.
 * - Days are UTC days, as the Worker counts them, so their dates are written in UTC.
 */
import { ChartPalette, TimeseriesChart } from "@cloudflare/kumo/components/chart";
import { dateLanguage } from "@podbay/i18n";
import { BarChart, LineChart } from "echarts/charts";
import {
	BrushComponent,
	GridComponent,
	ToolboxComponent,
	TooltipComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useSyncExternalStore } from "react";
import type { DailySeries } from "./series";

echarts.use([
	LineChart,
	BarChart,
	GridComponent,
	TooltipComponent,
	BrushComponent,
	ToolboxComponent,
	CanvasRenderer,
]);

/** Whether the page is drawn dark: the `data-mode` the app sets on the document. */
function subscribe(changed: () => void): () => void {
	const watcher = new MutationObserver(changed);
	watcher.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode"] });
	return () => watcher.disconnect();
}
const isDark = () => document.documentElement.getAttribute("data-mode") === "dark";

export default function DailyChart({
	series,
	type = "bar",
	height = 220,
}: {
	series: readonly DailySeries[];
	type?: "bar" | "line";
	height?: number;
}) {
	const dark = useSyncExternalStore(subscribe, isDark, () => false);
	const day = (time: number) =>
		new Intl.DateTimeFormat(dateLanguage(), {
			timeZone: "UTC",
			day: "numeric",
			month: "short",
		}).format(time);
	const fullDay = (time: number) =>
		new Intl.DateTimeFormat(dateLanguage(), { timeZone: "UTC", dateStyle: "medium" }).format(time);
	return (
		<TimeseriesChart
			echarts={echarts}
			type={type}
			isDarkMode={dark}
			height={height}
			data={series.map((one, index) => ({
				name: one.name,
				data: one.points.map(([time, count]): [number, number] => [time, count]),
				color: ChartPalette.categorical(index, dark),
			}))}
			yAxisMinInterval={1}
			xAxisTickFormat={day}
			tooltipTimestampFormat={fullDay}
			tooltipValueFormat={(value) => value.toLocaleString(dateLanguage())}
		/>
	);
}
