// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Sidebar, useSidebar } from "@cloudflare/kumo";
import {
	ArrowLeftIcon,
	DevicesIcon,
	EnvelopeSimpleIcon,
	HouseIcon,
	type Icon,
	ShieldCheckIcon,
	UserIcon,
} from "@phosphor-icons/react";
import { Outlet, useLocation } from "@tanstack/react-router";
import AccountMenu from "~/components/AccountMenu";
import { m, t } from "~/i18n";
import { isHeld, useMe } from "~/lib/session";

/** The pages of the account, one for each subject. */
const PAGES: readonly { to: string; label: string; icon: Icon }[] = [
	{ to: "/account", label: m("Home"), icon: HouseIcon },
	{ to: "/account/personal", label: m("Personal info"), icon: UserIcon },
	{ to: "/account/security", label: m("Sign-in and security"), icon: ShieldCheckIcon },
	{ to: "/account/devices", label: m("Devices"), icon: DevicesIcon },
	{ to: "/account/mailboxes", label: m("Your mailboxes"), icon: EnvelopeSimpleIcon },
];

/** Kumo's sidebar trigger, named in the app's own words: its own name is English. */
function MenuTrigger() {
	// On a phone the menu is a sheet, with a state of its own.
	const { open, openMobile, isMobile } = useSidebar();
	const shown = isMobile ? openMobile : open;
	return <Sidebar.Trigger aria-label={shown ? t("Hide the menu") : t("Show the menu")} />;
}

/**
 * A person's own account: a page for each subject, named by Kumo's sidebar, which on a phone is a
 * sheet opened from the bar. Someone the Worker holds until they set up the authenticator app
 * (ADR-0041, decision 14) sees no way to the other pages. The page keeps its place in the tree
 * whether they are held or not, so the recovery codes shown when the app is turned on stay on
 * the screen as the rest of the area comes back around them.
 */
export default function AccountLayout() {
	const { data: me } = useMe();
	const { pathname } = useLocation();
	const held = isHeld(me);
	const here = pathname.replace(/\/$/, "");
	return (
		<Sidebar.Provider defaultOpen className="h-dvh bg-kumo-recessed">
			{!held && (
				<Sidebar>
					<Sidebar.Header>
						<p className="m-0 px-2 text-base font-semibold text-kumo-default">{t("Account")}</p>
					</Sidebar.Header>
					<Sidebar.Content>
						<nav aria-label={t("Account")}>
							<Sidebar.Group>
								<Sidebar.Menu>
									{PAGES.map((page) => (
										<Sidebar.MenuButton
											key={page.to}
											icon={page.icon}
											href={page.to}
											active={page.to === here}
											aria-current={page.to === here ? "page" : undefined}
										>
											{t(page.label)}
										</Sidebar.MenuButton>
									))}
								</Sidebar.Menu>
							</Sidebar.Group>
						</nav>
					</Sidebar.Content>
					<Sidebar.Footer>
						<Sidebar.Menu>
							<Sidebar.MenuButton icon={ArrowLeftIcon} href="/">
								{t("Back to mail")}
							</Sidebar.MenuButton>
						</Sidebar.Menu>
					</Sidebar.Footer>
				</Sidebar>
			)}
			<div className="flex min-h-0 min-w-0 flex-1 flex-col">
				<header className="flex h-14 shrink-0 items-center gap-2 border-b border-kumo-line bg-kumo-base px-4">
					{!held && <MenuTrigger />}
					<span className="flex-1" />
					<AccountMenu />
				</header>
				<main className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 md:p-8">
					<div className="mx-auto max-w-3xl space-y-5">
						<Outlet />
					</div>
				</main>
			</div>
		</Sidebar.Provider>
	);
}
