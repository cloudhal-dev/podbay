// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Input, LayerDialog } from "@cloudflare/kumo";
import {
	EnvelopeSimpleIcon,
	type Icon,
	PlusIcon,
	UserIcon,
	UserPlusIcon,
} from "@phosphor-icons/react";
import { api, queryKeys } from "@podbay/mail/app";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { plural, t } from "~/i18n";
import { listPeople } from "~/lib/session";
import { useDeeds } from "./deeds";
import { finds } from "./find";
import { PEOPLE } from "./PeoplePage";
import { ADMIN_GROUPS } from "./parts";

const APPLE = /Mac|iP(hone|ad|od)/.test(navigator.userAgent);
/** The keys that open the search, as this device writes them. */
export const QUICK_SEARCH_KEYS = APPLE ? "⌘K" : "Ctrl K";

/** What is open over the page and has the keys: a dialog or a menu. */
const OVER =
	'[role="dialog"]:not([aria-modal="false"]), [role="alertdialog"]:not([aria-modal="false"]), [role="menu"]';
/** How many people, and how many mailboxes, are offered at most. */
const MOST = 6;

interface Hit {
	key: string;
	label: string;
	detail?: string;
	icon: Icon;
	/** A page to go to, or a deed to start. */
	to?: string;
	params?: Record<string, string>;
	go?: () => void;
}

/**
 * The quick search of the area: it goes to a page, a person or a mailbox, or starts one of the
 * two deeds a manager does most. It opens by a click or by Cmd or Ctrl with K, looks only in the
 * lists the area reads anyway, and asks the Worker for nothing it types. Down and Up move
 * through what was found; Enter in the field takes the first.
 */
export default function QuickSearch({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const [typed, setTyped] = useState("");
	const navigate = useNavigate();
	const deeds = useDeeds();
	const box = useRef<HTMLDivElement>(null);
	const field = useRef<HTMLInputElement>(null);
	const people = useQuery({ queryKey: PEOPLE, queryFn: listPeople, enabled: open });
	const mailboxes = useQuery({
		queryKey: queryKeys.registry,
		queryFn: api.listRegistry,
		enabled: open,
	});

	useEffect(() => {
		function onKey(event: globalThis.KeyboardEvent) {
			if (event.key.toLowerCase() !== "k" || event.altKey || event.shiftKey) return;
			if (!(event.metaKey || event.ctrlKey) || document.querySelector(OVER)) return;
			event.preventDefault();
			onOpenChange(true);
		}
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onOpenChange]);
	// It starts empty each time it opens, in the field. The field takes the focus a frame after the
	// dialog is drawn, once the dialog knows where the focus was and is to go back to.
	useEffect(() => {
		if (!open) return;
		setTyped("");
		const frame = requestAnimationFrame(() => field.current?.focus());
		return () => cancelAnimationFrame(frame);
	}, [open]);

	const { createMailbox } = deeds;
	const pages: Hit[] = ADMIN_GROUPS.flatMap((group) => group.parts).map((part) => ({
		key: part.to,
		label: t(part.label),
		icon: part.icon,
		to: part.to,
	}));
	const actions: Hit[] = [
		{ key: "invite", label: t("Invite a person"), icon: UserPlusIcon, go: () => deeds.invite() },
		...(createMailbox
			? [{ key: "mailbox", label: t("New Mailbox"), icon: PlusIcon, go: createMailbox }]
			: []),
	];
	const persons: Hit[] = (people.data ?? []).map((person) => ({
		key: person.id,
		label: person.name,
		detail: person.email,
		icon: UserIcon,
		to: "/admin/people/$personId",
		params: { personId: person.id },
	}));
	const boxes: Hit[] = (mailboxes.data ?? []).map((mailbox) => ({
		key: mailbox.address,
		label: mailbox.address,
		detail: mailbox.name,
		icon: EnvelopeSimpleIcon,
		to: "/admin/mailboxes/$mailboxId",
		params: { mailboxId: mailbox.address },
	}));
	const found = (hits: Hit[]) =>
		hits.filter((hit) => finds(typed, `${hit.label} ${hit.detail ?? ""}`)).slice(0, MOST);
	const groups = [
		{ label: t("Pages"), hits: found(pages) },
		{ label: t("Actions"), hits: found(actions) },
		{ label: t("People"), hits: found(persons) },
		{ label: t("Mailboxes"), hits: found(boxes) },
	].filter((group) => group.hits.length > 0);
	const all = groups.flatMap((group) => group.hits);

	function take(hit: Hit | undefined) {
		if (!hit) return;
		onOpenChange(false);
		if (hit.to) void navigate({ to: hit.to, params: hit.params });
		else hit.go?.();
	}

	/** Down and Up through the field and what was found, round both ends. */
	function onKeys(event: KeyboardEvent) {
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
		event.preventDefault();
		const stops = [...(box.current?.querySelectorAll<HTMLElement>("input, a, button") ?? [])];
		const at = stops.indexOf(document.activeElement as HTMLElement);
		stops.at((at + (event.key === "ArrowDown" ? 1 : -1)) % stops.length)?.focus();
	}

	return (
		<LayerDialog.Root open={open} onOpenChange={onOpenChange}>
			<LayerDialog.Content verticalAlign="top" closeLabel={t("Close")}>
				<LayerDialog.Title>{t("Quick search")}</LayerDialog.Title>
				<LayerDialog.Body>
					{/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows move between the controls inside it */}
					<div ref={box} onKeyDown={onKeys}>
						<Input
							ref={field}
							className="w-full"
							aria-label={t("Go to a page, a person or a mailbox")}
							placeholder={t("Go to a page, a person or a mailbox")}
							autoComplete="off"
							value={typed}
							onChange={(event) => setTyped(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter" && !event.nativeEvent.isComposing) take(all[0]);
							}}
						/>
						<p
							role="status"
							className={all.length === 0 ? "m-0 mt-4 text-sm text-kumo-subtle" : "sr-only"}
						>
							{all.length === 0
								? t("Nothing matches.")
								: plural(all.length, "{count} result", "{count} results")}
						</p>
						<div className="mt-3 h-96 max-h-[45dvh] space-y-3 overflow-y-auto">
							{groups.map((group) => (
								<section key={group.label} aria-label={group.label}>
									<h3 className="m-0 mb-1 px-3 text-xs font-medium text-kumo-subtle">
										{group.label}
									</h3>
									<ul className="m-0 list-none p-0">
										{group.hits.map((hit) => (
											<li key={hit.key}>
												{hit.to ? (
													<Link
														to={hit.to}
														params={hit.params}
														onClick={() => onOpenChange(false)}
														className="flex min-h-9 items-center gap-2 rounded-md px-3 py-1 text-sm text-kumo-default no-underline hover:bg-kumo-tint focus-visible:bg-kumo-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kumo-focus"
													>
														<hit.icon size={16} className="shrink-0 text-kumo-subtle" />
														<span className="shrink-0 max-sm:min-w-0 max-sm:shrink max-sm:truncate">
															{hit.label}
														</span>{" "}
														{hit.detail && (
															<span className="min-w-0 flex-1 truncate text-xs text-kumo-subtle">
																{hit.detail}
															</span>
														)}
													</Link>
												) : (
													<Button
														variant="ghost"
														size="sm"
														className="w-full justify-start"
														icon={<hit.icon size={16} className="text-kumo-subtle" />}
														onClick={() => take(hit)}
													>
														{hit.label}
													</Button>
												)}
											</li>
										))}
									</ul>
								</section>
							))}
						</div>
					</div>
				</LayerDialog.Body>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
