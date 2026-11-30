// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { Button, Tooltip } from "@cloudflare/kumo";
import {
	GearSixIcon,
	KeyboardIcon,
	ListIcon,
	MagnifyingGlassIcon,
	RobotIcon,
	ShieldCheckIcon,
	SlidersIcon,
	XIcon,
} from "@phosphor-icons/react";
import { Link, useLocation, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { type KeyboardEvent, useEffect, useState } from "react";
import { useSearchSuggestions } from "../hooks/useSearchSuggestions";
import { useUIStore } from "../hooks/useUIStore";
import { useMe } from "../host";
import { t } from "../i18n/index";
import { chosen, type Offer } from "../lib/search-suggestions";
import { useFeatures } from "../queries/config";
import DisplayMenu from "./DisplayMenu";
import SearchOptions from "./SearchOptions";
import SearchSuggestions from "./SearchSuggestions";

/** The id the `/` shortcut focuses. */
export const SEARCH_INPUT_ID = "mail-search";

/**
 * The top bar: the rail's toggle, the product, one wide search box, and the few things that are
 * about the whole mailbox rather than a message.
 */
export default function Header() {
	const [searchQuery, setSearchQuery] = useState("");
	const [optionsOpen, setOptionsOpen] = useState(false);
	const { mailboxId } = useParams({ strict: false });
	const navigate = useNavigate();
	const location = useLocation();
	const search = useSearch({ strict: false }) as { q?: string };
	const { toggleSidebar, toggleRail, toggleAgentPanel, isAgentPanelOpen, setShortcutHelpOpen } =
		useUIStore();
	const enabled = useFeatures();
	const hasAssistant = enabled.agent || enabled.mcp;
	const onSearchPage = location.pathname.includes("/search");
	const { data: me } = useMe();
	const suggest = useSearchSuggestions({ mailboxId, accountId: me?.user.id, text: searchQuery });

	// The box shows the search the page is showing.
	const urlQuery = search.q ?? "";
	useEffect(() => {
		setSearchQuery(onSearchPage ? urlQuery : "");
	}, [urlQuery, onSearchPage]);

	const toInbox = () => {
		if (mailboxId) {
			void navigate({
				to: "/mailbox/$mailboxId/emails/$folder",
				params: { mailboxId, folder: "inbox" },
			});
		}
	};

	const performSearch = (wanted = searchQuery) => {
		const q = wanted.trim();
		if (mailboxId && q) {
			void navigate({ to: "/mailbox/$mailboxId/search", params: { mailboxId }, search: { q } });
		}
	};

	/** A search run from the box (Enter, or a past search chosen) is remembered in this browser. */
	const runSearch = (wanted = searchQuery) => {
		suggest.ran(wanted);
		performSearch(wanted);
	};

	/**
	 * An offer chosen: a past search searches at once; anything else takes the place of the word
	 * being typed and waits for Enter.
	 */
	const choose = (offer: Offer) => {
		const next = chosen(searchQuery, offer);
		setSearchQuery(next);
		if (offer.kind === "past") runSearch(next);
		else suggest.onType();
	};

	const clearSearch = () => {
		setSearchQuery("");
		if (onSearchPage) toInbox();
	};

	const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		if (suggest.keyDown(e, choose)) return;
		if (e.key === "Enter") runSearch();
		if (e.key === "Escape") {
			if (searchQuery) clearSearch();
			else e.currentTarget.blur();
		}
	};

	const isSettingsActive = location.pathname.includes("/settings");

	return (
		<header className="flex h-16 shrink-0 print:hidden items-center gap-2 bg-kumo-recessed px-2 md:gap-3 md:px-3">
			{/* One button: slides the rail in on a phone, collapses it on a wide screen */}
			<Tooltip content={t("Main menu")} side="bottom" asChild>
				<Button
					variant="ghost"
					shape="square"
					icon={<ListIcon size={20} />}
					onClick={() => {
						if (window.matchMedia("(min-width: 768px)").matches) toggleRail();
						else toggleSidebar();
					}}
					aria-label={t("Main menu")}
					className="shrink-0"
				/>
			</Tooltip>
			<Link
				to="/"
				className="hidden shrink-0 pr-2 text-lg font-semibold text-kumo-default no-underline sm:block md:w-44"
			>
				Podbay
			</Link>

			<div className="relative flex min-w-0 flex-1 items-center md:max-w-2xl">
				<MagnifyingGlassIcon
					size={18}
					className="pointer-events-none absolute left-4 text-kumo-subtle"
				/>
				<input
					id={SEARCH_INPUT_ID}
					type="search"
					{...suggest.inputProps}
					aria-label={t("Search emails")}
					placeholder={t("Search mail")}
					autoComplete="off"
					value={searchQuery}
					onChange={(e) => {
						setSearchQuery(e.target.value);
						suggest.onType();
					}}
					onKeyDown={handleKeyDown}
					onFocus={suggest.onFocus}
					onBlur={suggest.onBlur}
					className="h-12 w-full rounded-full border border-transparent bg-kumo-fill pl-12 pr-20 text-sm text-kumo-default placeholder:text-kumo-subtle focus:border-kumo-line focus:bg-kumo-base focus:outline-none focus:ring-1 focus:ring-kumo-ring [&::-webkit-search-cancel-button]:hidden"
				/>
				{searchQuery && (
					<Button
						variant="ghost"
						shape="circle"
						size="sm"
						className="absolute right-11 text-kumo-subtle"
						icon={<XIcon size={16} />}
						aria-label={t("Clear search")}
						onClick={clearSearch}
					/>
				)}
				<Button
					variant="ghost"
					shape="circle"
					size="sm"
					className="absolute right-3 text-kumo-subtle"
					icon={<SlidersIcon size={16} />}
					aria-label={t("Search options")}
					title={t("Search options")}
					onClick={() => setOptionsOpen(true)}
				/>
				{suggest.open && (
					<SearchSuggestions
						id={suggest.listId}
						offers={suggest.offers}
						at={suggest.at}
						onChoose={choose}
						onHover={suggest.hover}
						onForget={suggest.forget}
						onForgetAll={suggest.forgetAll}
					/>
				)}
				<span className="sr-only" aria-live="polite">
					{suggest.said}
				</span>
				<SearchOptions
					open={optionsOpen}
					onOpenChange={setOptionsOpen}
					mailboxId={mailboxId}
					query={searchQuery}
					onSearch={(built) => {
						setSearchQuery(built);
						performSearch(built);
					}}
				/>
			</div>

			<div className="ml-auto flex shrink-0 items-center gap-0.5">
				<Tooltip content={t("Keyboard shortcuts")} side="bottom" asChild>
					<Button
						variant="ghost"
						shape="square"
						icon={<KeyboardIcon size={20} />}
						onClick={() => setShortcutHelpOpen(true)}
						aria-label={t("Keyboard shortcuts")}
						className="hidden md:inline-flex"
					/>
				</Tooltip>
				<DisplayMenu />
				{hasAssistant && (
					<Tooltip
						content={isAgentPanelOpen ? t("Hide agent panel") : t("Show agent panel")}
						side="bottom"
						asChild
					>
						<Button
							variant={isAgentPanelOpen ? "secondary" : "ghost"}
							shape="square"
							icon={<RobotIcon size={20} />}
							onClick={toggleAgentPanel}
							aria-label={t("Toggle agent panel")}
							className="hidden lg:inline-flex"
						/>
					</Tooltip>
				)}
				<Tooltip content={t("Settings")} side="bottom" asChild>
					<Button
						variant={isSettingsActive ? "secondary" : "ghost"}
						shape="square"
						icon={<GearSixIcon size={20} />}
						onClick={() => {
							if (!mailboxId) return;
							if (isSettingsActive) toInbox();
							else void navigate({ to: "/mailbox/$mailboxId/settings", params: { mailboxId } });
						}}
						aria-label={t("Settings")}
					/>
				</Tooltip>
				<Tooltip content={t("Sign-in and security")} side="bottom" asChild>
					<Button
						variant="ghost"
						shape="square"
						icon={<ShieldCheckIcon size={20} />}
						onClick={() => void navigate({ to: "/account/security" })}
						aria-label={t("Sign-in and security")}
					/>
				</Tooltip>
			</div>
		</header>
	);
}
