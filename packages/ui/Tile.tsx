// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { LayerCard, Loader } from "@cloudflare/kumo";

/**
 * One figure as a tile, on Kumo's layer card: what it counts, the number, and a line under it.
 * The figures are read here as numbers before any chart is drawn (ADR-0019, decision 6).
 */
export default function Tile({
	label,
	value,
	detail,
}: {
	label: string;
	value: number | undefined;
	detail?: string;
}) {
	return (
		<LayerCard render={<section aria-label={label} />}>
			<LayerCard.Secondary>
				<h3 className="m-0 text-sm font-medium text-kumo-strong">{label}</h3>
			</LayerCard.Secondary>
			<LayerCard.Primary>
				{value === undefined ? (
					<Loader />
				) : (
					<p className="m-0 text-3xl font-semibold text-kumo-default">{value}</p>
				)}
				{detail && <p className="m-0 mt-1 text-sm text-kumo-subtle">{detail}</p>}
			</LayerCard.Primary>
		</LayerCard>
	);
}
