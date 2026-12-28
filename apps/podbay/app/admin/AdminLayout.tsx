// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Sidebar, Tooltip, useSidebar } from "@cloudflare/kumo";
import {
	ArrowLeftIcon,
	CloudIcon,
	MagnifyingGlassIcon,
	ShieldCheckIcon,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { plural, t } from "~/i18n";
import { listInvitations, useMe } from "~/lib/session";
import NotFoundRoute from "~/routes/not-found";
import { DeedsProvider } from "./deeds";
import { INVITATIONS } from "./InvitePerson";
import { CrumbsSlot } from "./PageHead";
import { ADMIN_GROUPS } from "./parts";
import QuickSearch, { QUICK_SEARCH_KEYS } from "./QuickSearch";

/** Whether a person may manage the instance. The Worker decides again on every request. */
export const managesInstance = (role: string | undefined) => role === "owner" || role === "admin";

/**
 * Kumo's sidebar trigger, named in the app's own words: its own name is English. (The sidebar's
 * sheet on a phone names itself "Navigation" and takes no name of ours.)
 */
function MenuTrigger() {
	const { open, isMobile, openMobile } = useSidebar();
	const shown = isMobile ? openMobile : open;
	return <Sidebar.Trigger aria-label={shown ? t("Hide the menu") : t("Show the menu")} />;
}

/** The rail: which instance this is, the quick search, the parts in groups, the way back. */
function Rail({ onSearch }: { onSearch: () => void }) {
	const { pathname } = useLocation();
	const { setOpenMobile } = useSidebar();
	const invitations = useQuery({ queryKey: INVITATIONS, queryFn: listInvitations });
	const waiting = (invitations.data ?? []).filter((one) => one.state === "pending").length;
	// On a phone the rail is a sheet over the page: going to a page puts it away.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the page is what puts it away
	useEffect(() => setOpenMobile(false), [pathname, setOpenMobile]);
	return (
		<Sidebar>
			<Sidebar.Header>
				<span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-kumo-contrast text-kumo-inverse">
					<CloudIcon size={14} weight="fill" />
				</span>
				<div className="min-w-0 flex-1 pl-2 group-data-[state=collapsed]/sidebar:hidden">
					<p className="m-0 truncate text-sm font-semibold text-kumo-default">
						{window.location.host}
					</p>
					<p className="m-0 truncate text-xs text-kumo-subtle">{t("Administration")}</p>
				</div>
			</Sidebar.Header>
			<Sidebar.Content>
				<Sidebar.Group className="mb-3">
					<Sidebar.Menu>
						<Sidebar.MenuButton
							icon={MagnifyingGlassIcon}
							tooltip={t("Quick search")}
							aria-label={t("Quick search")}
							aria-keyshortcuts="Meta+K Control+K"
							className="ring ring-kumo-line"
							onClick={() => {
								setOpenMobile(false);
								onSearch();
							}}
						>
							{t("Quick search")}
							<kbd className="ml-auto font-sans text-xs text-kumo-subtle">{QUICK_SEARCH_KEYS}</kbd>
						</Sidebar.MenuButton>
					</Sidebar.Menu>
				</Sidebar.Group>
				<nav aria-label={t("Administration")}>
					{ADMIN_GROUPS.map((group) => (
						<Sidebar.Group key={group.parts[0]?.to}>
							{group.label && <Sidebar.GroupLabel>{t(group.label)}</Sidebar.GroupLabel>}
							<Sidebar.Menu>
								{group.parts.map((part) => {
									// The Overview is the area's own address; a part is active on its pages too.
									const active =
										part.to === "/admin"
											? pathname === "/admin" || pathname === "/admin/"
											: pathname === part.to || pathname.startsWith(`${part.to}/`);
									return (
										<Sidebar.MenuButton
											key={part.to}
											icon={part.icon}
											href={part.to}
											active={active}
											tooltip={t(part.label)}
											aria-current={active ? "page" : undefined}
										>
											{t(part.label)}
											{part.to === "/admin/invitations" && waiting > 0 && (
												<Sidebar.MenuBadge className="ml-auto">
													<span aria-hidden="true">{waiting}</span>
													<span className="sr-only">
														{plural(waiting, "{count} waiting", "{count} waiting")}
													</span>
												</Sidebar.MenuBadge>
											)}
										</Sidebar.MenuButton>
									);
								})}
							</Sidebar.Menu>
						</Sidebar.Group>
					))}
				</nav>
			</Sidebar.Content>
			<Sidebar.Footer>
				<Sidebar.Menu>
					<Sidebar.MenuButton icon={ArrowLeftIcon} href="/" tooltip={t("Back to mail")}>
						{t("Back to mail")}
					</Sidebar.MenuButton>
				</Sidebar.Menu>
			</Sidebar.Footer>
		</Sidebar>
	);
}

/**
 * The administration area (#127): where the instance is managed, apart from where mail is read.
 * It is Kumo's panel: its sidebar says which instance this is and names the parts in groups, its
 * bar has the way to the page, and the quick search goes to a page, a person or a mailbox from
 * anywhere. The sidebar folds to its icons, and on a phone it is a sheet opened from the bar. A
 * person who may not manage the instance sees no way in, and its addresses answer as not found.
 */
export default function AdminLayout() {
	const { data: me, isPending } = useMe();
	const navigate = useNavigate();
	const [searching, setSearching] = useState(false);
	// Where a page's head draws the way to the page.
	const [slot, setSlot] = useState<HTMLElement | null>(null);
	const search = useCallback(() => setSearching(true), []);
	if (isPending) return null;
	if (!managesInstance(me?.role)) return <NotFoundRoute />;
	return (
		<DeedsProvider>
			<Sidebar.Provider defaultOpen className="h-dvh bg-kumo-recessed">
				<Rail onSearch={search} />
				<div className="flex min-h-0 min-w-0 flex-1 flex-col">
					<header className="flex h-[58px] shrink-0 items-center gap-2 border-b border-kumo-line bg-kumo-base px-4">
						<MenuTrigger />
						<div ref={setSlot} className="flex min-w-0 flex-1 items-center" />
						<span className="md:hidden">
							<Button
								variant="ghost"
								shape="square"
								icon={<MagnifyingGlassIcon size={20} />}
								onClick={search}
								aria-label={t("Quick search")}
							/>
						</span>
						{/* The person's own account, as the mail screens' bar has it. */}
						<Tooltip content={t("Sign-in and security")} side="bottom" asChild>
							<Button
								variant="ghost"
								shape="square"
								icon={<ShieldCheckIcon size={20} />}
								onClick={() => void navigate({ to: "/account/security" })}
								aria-label={t("Sign-in and security")}
							/>
						</Tooltip>
					</header>
					<main className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 md:p-8">
						<div className="mx-auto max-w-6xl">
							<CrumbsSlot value={slot}>
								<Outlet />
							</CrumbsSlot>
						</div>
					</main>
				</div>
				<QuickSearch open={searching} onOpenChange={setSearching} />
			</Sidebar.Provider>
		</DeedsProvider>
	);
}
