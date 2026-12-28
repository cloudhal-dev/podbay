// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { CaretRightIcon } from "@phosphor-icons/react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { m, t } from "~/i18n";

/** What a person is on the instance, in a word. */
export const INSTANCE_ROLE = {
	owner: m("Owner"),
	admin: m("Administrator"),
	member: m("Member"),
} as const;

/** The head of a page of the account: its title, one line of what it is for, and the tab's title. */
export function Head({ title, about }: { title: string; about: string }) {
	useAccountTitle(title);
	return (
		<div>
			<h1 className="m-0 text-2xl font-semibold text-kumo-default">{title}</h1>
			<p className="m-0 mt-1 text-sm text-kumo-subtle">{about}</p>
		</div>
	);
}

/** The tab's title, narrowest first: "Devices - Account - Podbay". */
export function useAccountTitle(...parts: string[]): void {
	const title = [...parts, t("Account"), "Podbay"].join(" - ");
	useEffect(() => {
		document.title = title;
		return () => {
			document.title = "Podbay";
		};
	}, [title]);
}

/** Lines that each lead to a place, edge to edge in the section they stand in. */
export function LinkRows({ children }: { children: ReactNode }) {
	return (
		<ul className="-mx-5 -mb-5 mt-0 list-none divide-y divide-kumo-line border-t border-kumo-line p-0">
			{children}
		</ul>
	);
}

/** One such line: what it is, where it stands, and the whole of it is the link. */
export function LinkRow({
	icon,
	name,
	detail,
	end,
	link,
}: {
	icon: ReactNode;
	name: ReactNode;
	detail: ReactNode;
	end?: ReactNode;
	link: Pick<LinkProps, "to" | "params" | "search">;
}) {
	return (
		<li>
			<Link
				{...link}
				className="flex items-center gap-4 px-5 py-3 text-sm text-kumo-default no-underline transition-colors hover:bg-kumo-tint focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-kumo-brand"
			>
				{icon}
				<span className="min-w-0 flex-1">
					<span className="block font-medium wrap-anywhere">{name}</span>
					<span className="block text-kumo-subtle wrap-anywhere">{detail}</span>
				</span>
				{end}
				<CaretRightIcon size={16} className="shrink-0 text-kumo-subtle" />
			</Link>
		</li>
	);
}
