// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { type AnyRoute, createRoute } from "@tanstack/react-router";
import AdminLayout from "./AdminLayout";
import AuditPage from "./AuditPage";
import InvitationsPage from "./InvitationsPage";
import MailboxesPage from "./MailboxesPage";
import MailboxPage, { MAILBOX_TABS, type MailboxTab } from "./MailboxPage";
import OverviewPage from "./OverviewPage";
import PeoplePage from "./PeoplePage";
import PersonPage from "./PersonPage";
import SettingsPage from "./SettingsPage";

/**
 * The filters of a list, in the address so a filtered list can be linked to and reloaded: only
 * the ones it has, and only as text. A value the list does not know matches nothing, and the
 * list then offers to clear it.
 */
const filters =
	(...keys: string[]) =>
	(search: Record<string, unknown>): Record<string, string | undefined> =>
		Object.fromEntries(
			keys.map((key) => [key, typeof search[key] === "string" ? search[key] : undefined]),
		);

/**
 * The routes of the administration area under `/admin` (#127), made under the router's root. The
 * area keeps its screens in this directory and reaches into none of the mail screens.
 */
export function adminRoutes(root: AnyRoute) {
	const area = createRoute({ getParentRoute: () => root, path: "/admin", component: AdminLayout });
	const index = createRoute({ getParentRoute: () => area, path: "/", component: OverviewPage });
	const people = createRoute({
		getParentRoute: () => area,
		path: "people",
		component: PeoplePage,
		validateSearch: filters("role"),
	});
	const person = createRoute({
		getParentRoute: () => area,
		path: "people/$personId",
		component: PersonPage,
	});
	const invitations = createRoute({
		getParentRoute: () => area,
		path: "invitations",
		component: InvitationsPage,
		validateSearch: filters("state", "role"),
	});
	const mailboxes = createRoute({
		getParentRoute: () => area,
		path: "mailboxes",
		component: MailboxesPage,
		validateSearch: filters("you", "owner"),
	});
	const mailbox = createRoute({
		getParentRoute: () => area,
		path: "mailboxes/$mailboxId",
		component: MailboxPage,
		// The part of the mailbox shown, in the address so it can be linked to.
		validateSearch: (search: Record<string, unknown>): { tab?: MailboxTab } => ({
			tab: MAILBOX_TABS.includes(search.tab as MailboxTab) ? (search.tab as MailboxTab) : undefined,
		}),
	});
	const audit = createRoute({
		getParentRoute: () => area,
		path: "audit",
		component: AuditPage,
		validateSearch: filters("actor", "mailbox", "action"),
	});
	const settings = createRoute({
		getParentRoute: () => area,
		path: "settings",
		component: SettingsPage,
	});
	return area.addChildren([
		index,
		people,
		person,
		invitations,
		mailboxes,
		mailbox,
		audit,
		settings,
	]);
}
