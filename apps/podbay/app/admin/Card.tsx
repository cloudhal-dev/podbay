// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { LayerCard } from "@cloudflare/kumo";
import type { ReactNode } from "react";

/**
 * A part of a page of the administration area, on Kumo's layer card: its title (and an action
 * beside it) on the card's upper layer, what it holds below.
 */
export default function Card({
	title,
	description,
	action,
	flush = false,
	children,
}: {
	title: string;
	description?: string;
	action?: ReactNode;
	/** What it holds goes to the card's edges: rows, which have room of their own. */
	flush?: boolean;
	children?: ReactNode;
}) {
	return (
		<LayerCard>
			<LayerCard.Secondary className="flex items-center justify-between gap-3">
				<h2 className="m-0 text-base font-semibold text-kumo-default">{title}</h2>
				{action}
			</LayerCard.Secondary>
			<LayerCard.Primary className={flush ? "p-0" : undefined}>
				{description && <p className="m-0 mb-4 text-sm text-kumo-subtle">{description}</p>}
				{children}
			</LayerCard.Primary>
		</LayerCard>
	);
}

/** A list of facts: the name of each on the left, its value on the right, one row each. */
export function Facts({ of }: { of: readonly (readonly [string, ReactNode])[] }) {
	return (
		<dl className="m-0 divide-y divide-kumo-line text-sm">
			{of.map(([name, value]) => (
				<div key={name} className="flex items-baseline justify-between gap-4 px-4 py-2.5">
					<dt className="shrink-0 text-kumo-subtle">{name}</dt>
					<dd className="m-0 min-w-0 text-right text-kumo-default wrap-anywhere">{value}</dd>
				</div>
			))}
		</dl>
	);
}
