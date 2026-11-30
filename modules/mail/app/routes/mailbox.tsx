// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { Outlet, useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import AgentSidebar from "../components/AgentSidebar";
import ComposeWindow from "../components/ComposeWindow";
import Header, { SEARCH_INPUT_ID } from "../components/Header";
import ManagerChangesNotice from "../components/ManagerChangesNotice";
import NewMailNotifier from "../components/NewMailNotifier";
import ShortcutHelp from "../components/ShortcutHelp";
import Sidebar from "../components/Sidebar";
import StorageNotice from "../components/StorageNotice";
import UnsentNotifier from "../components/UnsentNotifier";
import { useLive } from "../hooks/useLive";
import { useShortcuts } from "../hooks/useShortcuts";
import { useUIStore } from "../hooks/useUIStore";
import { t } from "../i18n/index";
import { useFeatures } from "../queries/config";
import { useFolders } from "../queries/folders";
import { useMailbox } from "../queries/mailboxes";

/**
 * The frame of a mailbox: the top bar across the whole width, the rail on the left, the mail in
 * a rounded surface, the assistant on the right when it is on, and the compose window floating
 * over all of it.
 */
export default function MailboxRoute() {
	const { mailboxId } = useParams({ strict: false });
	const navigate = useNavigate();
	// Prefetch mailbox data for child components
	useMailbox(mailboxId);
	// One connection for each tab, to the mailbox on screen: it says when something changed.
	useLive(mailboxId);
	const enabled = useFeatures();
	const hasAssistant = enabled.agent || enabled.mcp;
	const prevMailboxIdRef = useRef<string | undefined>(undefined);
	const {
		isSidebarOpen,
		closeSidebar,
		isAgentPanelOpen,
		closePanel,
		closeCompose,
		startCompose,
		setShortcutHelpOpen,
	} = useUIStore();

	useEffect(() => {
		if (prevMailboxIdRef.current && mailboxId && prevMailboxIdRef.current !== mailboxId) {
			closePanel();
			closeCompose();
			closeSidebar();
		}

		prevMailboxIdRef.current = mailboxId;
	}, [mailboxId, closeCompose, closePanel, closeSidebar]);

	// The tab says how much is unread, so it can be seen from another tab.
	const { data: places = [] } = useFolders(mailboxId);
	const unread = places.find((place) => place.id === "inbox")?.unreadCount ?? 0;
	useEffect(() => {
		document.title = `${unread > 0 ? `(${unread}) ` : ""}${mailboxId ?? t("Mail")} - Podbay`;
		return () => {
			document.title = "Podbay";
		};
	}, [unread, mailboxId]);

	const goTo = (folder: string) => {
		if (mailboxId) {
			void navigate({ to: "/mailbox/$mailboxId/emails/$folder", params: { mailboxId, folder } });
		}
	};
	useShortcuts({
		c: () => startCompose(),
		"/": () => document.getElementById(SEARCH_INPUT_ID)?.focus(),
		"?": () => setShortcutHelpOpen(true),
		// Takes back the last move, while its note is still on screen.
		z: () => useUIStore.getState().lastUndo?.(),
		"g i": () => goTo("inbox"),
		"g t": () => goTo("sent"),
		"g d": () => goTo("draft"),
		"g s": () => {
			if (mailboxId) {
				void navigate({
					to: "/mailbox/$mailboxId/search",
					params: { mailboxId },
					search: { q: "is:starred" },
				});
			}
		},
	});

	return (
		<div className="flex h-screen flex-col overflow-hidden bg-kumo-recessed print:block print:h-auto print:overflow-visible print:bg-white">
			<Header />
			<div className="flex min-h-0 flex-1 print:block">
				{/* Phone: the rail slides over the list */}
				{isSidebarOpen && (
					<button
						type="button"
						className="fixed inset-0 z-30 bg-black/30 md:hidden"
						onClick={closeSidebar}
						onKeyDown={(e) => e.key === "Escape" && closeSidebar()}
						tabIndex={-1}
						aria-label={t("Close sidebar")}
					/>
				)}
				<div
					className={`fixed inset-y-0 left-0 z-40 transform transition-transform duration-200 ease-in-out md:relative md:z-0 md:translate-x-0 print:hidden ${
						isSidebarOpen ? "translate-x-0" : "-translate-x-full"
					}`}
				>
					<Sidebar />
				</div>

				<main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-kumo-base md:mb-2 md:mr-2 md:rounded-2xl md:border md:border-kumo-line print:m-0 print:block print:overflow-visible print:border-0">
					{/* An owner is told, above every screen of the mailbox, of member changes made by someone who was not an owner (#13). */}
					<ManagerChangesNotice mailboxId={mailboxId} />
					{/* Every member is told when the mailbox fills up, refuses new mail or is full (ADR-0027). */}
					<StorageNotice mailboxId={mailboxId} />
					<div className="min-h-0 flex-1 print:block">
						<Outlet />
					</div>
				</main>

				{hasAssistant && isAgentPanelOpen && (
					<div className="hidden w-[380px] shrink-0 flex-col overflow-hidden bg-kumo-base lg:mb-2 lg:mr-2 lg:flex lg:rounded-2xl lg:border lg:border-kumo-line print:hidden">
						<AgentSidebar />
					</div>
				)}
			</div>

			<ComposeWindow />
			<NewMailNotifier mailboxId={mailboxId} />
			<UnsentNotifier mailboxId={mailboxId} />
			<ShortcutHelp />
		</div>
	);
}
