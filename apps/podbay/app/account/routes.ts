// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { type AnyRoute, createRoute } from "@tanstack/react-router";
import AccountLayout from "./AccountLayout";
import DevicesPage from "./DevicesPage";
import HomePage from "./HomePage";
import MailboxesPage from "./MailboxesPage";
import PersonalPage from "./PersonalPage";
import SecurityPage from "./SecurityPage";

/**
 * The routes of a person's own account under `/account`, made under the router's root. The
 * address `/account/security` is where someone without a required authenticator app is led
 * (ADR-0041): the router names it.
 */
export function accountRoutes(root: AnyRoute) {
	const area = createRoute({
		getParentRoute: () => root,
		path: "/account",
		component: AccountLayout,
	});
	const home = createRoute({ getParentRoute: () => area, path: "/", component: HomePage });
	const personal = createRoute({
		getParentRoute: () => area,
		path: "personal",
		component: PersonalPage,
	});
	const security = createRoute({
		getParentRoute: () => area,
		path: "security",
		component: SecurityPage,
		// Which of its lines is open when the page is, so a place can lead to one.
		validateSearch: (search: Record<string, unknown>): { open?: string } =>
			typeof search.open === "string" ? { open: search.open } : {},
	});
	const devices = createRoute({
		getParentRoute: () => area,
		path: "devices",
		component: DevicesPage,
	});
	const mailboxes = createRoute({
		getParentRoute: () => area,
		path: "mailboxes",
		component: MailboxesPage,
	});
	return area.addChildren([home, personal, security, devices, mailboxes]);
}
