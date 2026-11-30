// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import { t } from "../i18n/index";
import {
	forgetMailboxSearches,
	forgetSearch,
	type PastSearch,
	pastSearches,
	rememberSearch,
} from "../lib/past-searches";
import {
	addressAsked,
	asksForAddresses,
	type Offer,
	offersFor,
	wordBeingTyped,
} from "../lib/search-suggestions";
import { useLabels } from "../queries/labels";
import { useMailbox } from "../queries/mailboxes";
import { useKnownAddresses } from "./useKnownAddresses";

/** How long after the last key the mailbox is asked for addresses: a pause in typing. */
const ASK_AFTER_MS = 200;
/** No addresses: one array, so what is offered is not worked out again on every render. */
const NONE: readonly string[] = [];

/**
 * What the search box offers and how the keyboard moves through it (ADR-0026). Past searches
 * are read from this browser when the box gets the focus, for this account and this mailbox.
 * Known addresses are asked of the mailbox only by a member who may write from it (ADR-0012,
 * decision 18): a reader is offered none and nothing is asked. The mailbox is asked at most
 * once at a time, after a pause, and its answers are kept in memory only.
 */
export function useSearchSuggestions({
	mailboxId,
	accountId,
	text,
}: {
	mailboxId: string | undefined;
	accountId: string | undefined;
	text: string;
}) {
	const listId = useId();
	const [past, setPast] = useState<PastSearch[]>([]);
	const [focused, setFocused] = useState(false);
	/** Escape, or a search that was run, puts the list away until the next key or focus. */
	const [dismissed, setDismissed] = useState(false);
	/** The offer the keyboard is on, or -1 for none: Enter then searches what is typed. */
	const [at, setAt] = useState(-1);
	/** Said to someone who cannot see a past search go. */
	const [said, setSaid] = useState("");
	const [answer, setAnswer] = useState<{ typed: string; addresses: string[] } | null>(null);

	const { data: mailbox } = useMailbox(mailboxId);
	const mayAsk = asksForAddresses(mailbox?.role);
	const { data: labels = [] } = useLabels(mailboxId);
	const known = useKnownAddresses(mailboxId);
	const labelNames = useMemo(() => labels.map((label) => label.name), [labels]);

	const asked = addressAsked(wordBeingTyped(text).word);
	const askedFor = mayAsk && focused && asked !== null ? asked.typed : null;
	useEffect(() => {
		if (askedFor === null) return;
		const stop = new AbortController();
		const timer = window.setTimeout(async () => {
			const written = await known.written(askedFor, stop.signal);
			if (stop.signal.aborted) return;
			setAnswer({ typed: askedFor, addresses: written.map((one) => one.address) });
		}, ASK_AFTER_MS);
		// A newer word, or leaving the box, makes the question stale: it is not waited for.
		return () => {
			window.clearTimeout(timer);
			stop.abort();
		};
	}, [askedFor, known]);

	const addresses = askedFor !== null && answer?.typed === askedFor ? answer.addresses : NONE;
	const offers = useMemo(
		() => offersFor(text, past, labelNames, addresses),
		[text, past, labelNames, addresses],
	);
	const open = focused && !dismissed && offers.length > 0;
	const highlighted = open && at < offers.length ? at : -1;

	function readPast() {
		if (accountId === undefined || mailboxId === undefined) return setPast([]);
		setPast(pastSearches(accountId, mailboxId, Date.now()));
	}

	function forget(q: string) {
		if (accountId === undefined || mailboxId === undefined) return;
		setPast(forgetSearch(accountId, mailboxId, q));
		setAt(-1);
		setSaid(t("The search {search} is forgotten", { search: q }));
	}

	function forgetAll() {
		if (accountId === undefined || mailboxId === undefined) return;
		forgetMailboxSearches(accountId, mailboxId);
		setPast([]);
		setAt(-1);
		setSaid(t("Past searches are forgotten"));
	}

	return {
		listId,
		offers,
		open,
		at: highlighted,
		said,
		/** The input's own attributes of a combobox. */
		inputProps: {
			role: "combobox",
			"aria-expanded": open,
			"aria-controls": listId,
			"aria-autocomplete": "list",
			"aria-activedescendant": highlighted >= 0 ? `${listId}-${highlighted}` : undefined,
		} as const,
		onFocus() {
			readPast();
			setFocused(true);
			setDismissed(false);
			setAt(-1);
		},
		onBlur() {
			setFocused(false);
			setAt(-1);
		},
		/** A key typed into the box: the list comes back, and nothing is highlighted. */
		onType() {
			setDismissed(false);
			setAt(-1);
		},
		/** A search was run: it is remembered, and the list goes until the next key. */
		ran(q: string) {
			if (accountId !== undefined && mailboxId !== undefined)
				setPast(rememberSearch(accountId, mailboxId, q, Date.now()));
			setDismissed(true);
			setAt(-1);
		},
		hover: setAt,
		forget,
		forgetAll,
		/**
		 * The keys the list takes: Down and Up move, Enter chooses what is highlighted, Escape puts
		 * the list away, Shift+Delete forgets a highlighted past search. Returns whether it took the
		 * key; any other key is the box's, so Enter with nothing highlighted searches.
		 */
		keyDown(event: KeyboardEvent<HTMLInputElement>, choose: (offer: Offer) => void): boolean {
			if (!open) return false;
			if (event.key === "ArrowDown" || event.key === "ArrowUp") {
				event.preventDefault();
				const step = event.key === "ArrowDown" ? 1 : -1;
				const from = highlighted < 0 ? (step > 0 ? -1 : offers.length) : highlighted;
				setAt((from + step + offers.length) % offers.length);
				return true;
			}
			const offer = offers[highlighted];
			if (event.key === "Enter" && offer !== undefined) {
				event.preventDefault();
				choose(offer);
				return true;
			}
			if (event.key === "Delete" && event.shiftKey && offer?.kind === "past") {
				event.preventDefault();
				forget(offer.text);
				return true;
			}
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				setDismissed(true);
				setAt(-1);
				return true;
			}
			return false;
		},
	};
}
