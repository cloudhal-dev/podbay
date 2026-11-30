// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button } from "@cloudflare/kumo";
import { AtIcon, ClockCounterClockwiseIcon, FunnelIcon, XIcon } from "@phosphor-icons/react";
import type { MouseEvent } from "react";
import { t } from "../i18n/index";
import type { Offer } from "../lib/search-suggestions";

const ICONS = {
	past: ClockCounterClockwiseIcon,
	operator: FunnelIcon,
	address: AtIcon,
} as const;

/**
 * The list under the search box (ADR-0026): what the box offers, in the order it offers it. It
 * belongs to the box, which keeps the focus while an offer is pressed, as the address field's
 * list does. A past search has a Forget button, and while past searches are offered the foot of
 * the list forgets all of them for this mailbox, in this browser.
 */
export default function SearchSuggestions({
	id,
	offers,
	at,
	onChoose,
	onHover,
	onForget,
	onForgetAll,
}: {
	id: string;
	offers: readonly Offer[];
	/** The offer the keyboard is on, or -1. */
	at: number;
	onChoose: (offer: Offer) => void;
	onHover: (at: number) => void;
	onForget: (q: string) => void;
	onForgetAll: () => void;
}) {
	const hasPast = offers.some((offer) => offer.kind === "past");
	// Every press inside the list is taken on mouse down, so the box keeps the focus.
	return (
		<div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-lg border border-kumo-line bg-kumo-elevated shadow-lg print:hidden">
			<div
				id={id}
				role="listbox"
				aria-label={t("Search suggestions")}
				className="max-h-96 overflow-auto p-1"
			>
				{offers.map((offer, index) => {
					const Icon = ICONS[offer.kind];
					return (
						<div
							key={`${offer.kind} ${offer.text}`}
							id={`${id}-${index}`}
							role="option"
							tabIndex={-1}
							aria-selected={index === at}
							onMouseDown={(event) => {
								event.preventDefault();
								onChoose(offer);
							}}
							onMouseEnter={() => onHover(index)}
							className={`flex cursor-pointer items-center gap-3 rounded px-2 py-1.5 text-sm text-kumo-default ${
								index === at ? "bg-kumo-tint" : ""
							}`}
						>
							<Icon size={16} aria-hidden="true" className="shrink-0 text-kumo-subtle" />
							<span className="min-w-0 flex-1 truncate">
								<span>{offer.text}</span>
								{offer.about !== null && (
									<span className="ml-2 text-kumo-subtle">{offer.about}</span>
								)}
							</span>
							{offer.kind === "past" && (
								<Button
									variant="ghost"
									shape="circle"
									size="sm"
									tabIndex={-1}
									title={t("Forget this search (Shift+Delete)")}
									aria-label={t("Forget the search {search}", { search: offer.text })}
									onMouseDown={(event: MouseEvent) => {
										event.preventDefault();
										event.stopPropagation();
										onForget(offer.text);
									}}
									className="-my-1 shrink-0 text-kumo-subtle"
									icon={<XIcon size={12} />}
								/>
							)}
						</div>
					);
				})}
			</div>
			{hasPast && (
				<div className="flex justify-end border-t border-kumo-line p-1">
					<Button
						variant="ghost"
						size="sm"
						tabIndex={-1}
						onMouseDown={(event: MouseEvent) => {
							event.preventDefault();
							onForgetAll();
						}}
					>
						{t("Forget past searches")}
					</Button>
				</div>
			)}
		</div>
	);
}
