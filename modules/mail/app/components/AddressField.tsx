// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button } from "@cloudflare/kumo";
import { XIcon } from "@phosphor-icons/react";
import {
	type KeyboardEvent,
	type MouseEvent,
	type Ref,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { nameOf, RECIPIENT_NAME_LIMITS, recipientName } from "../../shared/index";
import type { KnownSource } from "../hooks/useKnownAddresses";
import { t } from "../i18n/index";
import {
	chipOf,
	joinTyped,
	lastAddress,
	looksLikeAddress,
	mergeSuggestions,
	type Suggestion,
	splitTyped,
	type TypedChip,
	typedByPerson,
	typeNamed,
} from "../lib/address-suggestions";

/** How long after the last key the mailbox is asked: not for every letter of a fast typist. */
const ASK_AFTER_MS = 120;

/**
 * A field for one or more addresses. An address that is done becomes a chip that can be taken
 * off; a comma, a semicolon, Enter or leaving the field ends the one in hand. While an address
 * is typed, addresses are offered: first the ones the mailbox has written to, which it is asked
 * for, then the ones the loaded lists show. Arrows choose, Enter or Tab takes, and an address
 * the mailbox remembers can be forgotten from its suggestion (its button, or Shift with
 * Delete). The value stays what it always was, addresses separated by commas.
 *
 * A recipient can have a name (ADR-0024): typed as "Name <address>", or taken with a suggestion
 * that has one. Typing the address again with another name changes it. The names live beside the
 * value, by address, and a chip shows the name with the whole address. A name a recipient's name
 * cannot be is left out, and the field says so.
 */
export default function AddressField({
	id,
	value,
	onChange,
	names,
	onName,
	known,
	className,
	required,
	inputRef,
}: {
	id: string;
	value: string;
	onChange: (value: string) => void;
	/** The names given so far, by address in lower case, for this field and the others. */
	names: Readonly<Record<string, string>>;
	/** A recipient was given a name, or lost it with `null`. */
	onName: (address: string, name: string | null) => void;
	/** Where the addresses to offer come from. Asked when the field is used, not on every render. */
	known: KnownSource;
	className: string;
	required?: boolean;
	inputRef?: Ref<HTMLInputElement>;
}) {
	const listId = useId();
	const [offered, setOffered] = useState<Suggestion[]>([]);
	const [at, setAt] = useState(0);
	const [focused, setFocused] = useState(false);
	/** Said to someone who cannot see the suggestion go. */
	const [said, setSaid] = useState("");
	/** Shown under the chips when a name that was typed was left out. */
	const [note, setNote] = useState("");
	/** What the mailbox is being asked for; a newer question, or leaving, makes an answer stale. */
	const asking = useRef<{ value: string; stop: AbortController; timer: number } | null>(null);
	/** What is on screen now, for an answer that arrives later. */
	const shown = useRef({ offered, at });
	shown.current = { offered, at };
	const open = offered.length > 0;
	const { done, typing } = splitTyped(value);
	/** The value this field last made itself. Any other value was given to it. */
	const made = useRef<string | null>(null);
	/**
	 * What of the field was given and not typed (an answer's recipient, the address a new
	 * message starts with): a piece that holds it is never read for a name, so nothing a stranger
	 * wrote becomes one (ADR-0024, decision 7). Asked again whenever a value is given.
	 */
	const given = useRef("");
	if (value !== made.current) {
		made.current = value;
		given.current = typing.trim();
	}
	/** Hands the parent a value this field made. */
	function emit(next: string) {
		made.current = next;
		onChange(next);
	}

	function stopAsking() {
		if (asking.current === null) return;
		window.clearTimeout(asking.current.timer);
		asking.current.stop.abort();
		asking.current = null;
	}
	// A question still open when the field goes is not waited for.
	useEffect(
		() => () => {
			if (asking.current === null) return;
			window.clearTimeout(asking.current.timer);
			asking.current.stop.abort();
		},
		[],
	);

	/** Offers what the loaded lists show at once, and the mailbox's own answers when they come. */
	function offer(next: string) {
		stopAsking();
		setOffered(mergeSuggestions([], known.loaded(), next, known.forgotten));
		setAt(0);
		if (lastAddress(next) === "") return;
		const stop = new AbortController();
		const timer = window.setTimeout(async () => {
			const written = await known.written(lastAddress(next), stop.signal);
			if (asking.current?.value !== next || stop.signal.aborted) return;
			asking.current = null;
			const merged = mergeSuggestions(written, known.loaded(), next, known.forgotten);
			// The suggestion the keyboard is on stays the one it is on, where it is still offered.
			const chosen = shown.current.offered[shown.current.at]?.address;
			setOffered(merged);
			setAt(
				Math.max(
					0,
					merged.findIndex((one) => one.address === chosen),
				),
			);
		}, ASK_AFTER_MS);
		asking.current = { value: next, stop, timer };
	}

	/** The names typed with addresses that are done: kept, or said to be left out. */
	function named(chips: readonly TypedChip[], givenEnded: boolean) {
		// What was given is a chip now: what follows in the field is the person's own.
		if (givenEnded) given.current = "";
		for (const chip of chips) {
			if (chip.name !== null && nameOf(names, chip.address) !== chip.name) {
				onName(chip.address, chip.name);
			}
		}
		setNote(
			chips.some((chip) => chip.leftOut)
				? t(
						'The name was left out. A name has at most {characters} characters, with no invisible marks or unusual spaces, and none of @ < > ‹ › " \\ : or =?',
						{ characters: RECIPIENT_NAME_LIMITS.name },
					)
				: "",
		);
	}

	/** Ends what is in hand as a chip, with a name the person typed beside its address. */
	function end(piece: string) {
		const chip = chipOf(piece, given.current);
		emit(joinTyped([...done, chip.address], ""));
		named([chip], !typedByPerson(piece.trim(), given.current));
	}

	// An address the field was given (a reply's recipient), or one left when the field is, is done.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `end` reads the fields it needs when it runs
	useEffect(() => {
		if (!focused && typing.trim() !== "") end(typing);
	}, [focused, typing, done, onChange]);

	function type(text: string) {
		const next = typeNamed(done, text, given.current);
		emit(next.value);
		if (next.chips.length > 0) named(next.chips, next.givenEnded);
		offer(next.value);
	}

	function take(one: Pick<Suggestion, "address" | "name">) {
		stopAsking();
		emit(joinTyped([...done, one.address], ""));
		// A suggestion's name is the one the mailbox learned when a person gave it.
		const name = one.name === null ? null : recipientName(one.name);
		if (name !== null && nameOf(names, one.address) !== name) onName(one.address, name);
		setOffered([]);
	}

	/** Takes a chip off, and its name with it. */
	function remove(address: string, rest: string[]) {
		emit(joinTyped(rest, typing));
		if (nameOf(names, address) !== undefined) onName(address, null);
	}

	/** The mailbox forgets an address it remembered; the suggestion goes, the typing stays. */
	async function forget(one: Suggestion) {
		if (one.id === null) return;
		try {
			await known.forget({ id: one.id, address: one.address, name: one.name });
		} catch {
			setSaid(t("{address} could not be forgotten", { address: one.address }));
			return;
		}
		setSaid(t("{address} is forgotten", { address: one.address }));
		setOffered((before) => before.filter((other) => other.address !== one.address));
		setAt(0);
	}

	function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
		if (open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			setAt((at + step + offered.length) % offered.length);
		} else if (open && (event.key === "Enter" || event.key === "Tab")) {
			const chosen = offered[at];
			if (chosen === undefined) return;
			event.preventDefault();
			// Enter takes the suggestion; it must not also send the message.
			event.stopPropagation();
			take(chosen);
		} else if (open && event.key === "Delete" && event.shiftKey && offered[at]?.id != null) {
			event.preventDefault();
			void forget(offered[at]);
		} else if (open && event.key === "Escape") {
			event.stopPropagation();
			stopAsking();
			setOffered([]);
		} else if (event.key === "Enter" && typing.trim() !== "") {
			// Enter ends the address in hand, and only then is Enter anything else.
			event.preventDefault();
			event.stopPropagation();
			stopAsking();
			end(typing);
			setOffered([]);
		} else if (event.key === "Backspace" && typing === "" && done.length > 0) {
			event.preventDefault();
			remove(done[done.length - 1] ?? "", done.slice(0, -1));
		}
	}

	return (
		<div className="relative flex min-w-0 flex-1 flex-wrap items-center gap-1 py-1">
			{done.map((address, index) => (
				<span
					key={address.toLowerCase()}
					title={looksLikeAddress(address) ? undefined : t("This does not look like an address")}
					className={`flex max-w-full items-center gap-1 rounded-full border py-0.5 pl-2.5 pr-1 text-xs ${
						looksLikeAddress(address)
							? "border-kumo-line bg-kumo-recessed text-kumo-default"
							: "border-kumo-danger text-kumo-danger"
					}`}
				>
					{/* A name stands beside the whole address, never in its place (ADR-0024). */}
					<span className="truncate">
						{nameOf(names, address) !== undefined && (
							<span className="mr-1 font-medium">{nameOf(names, address)}</span>
						)}
						<span className={nameOf(names, address) !== undefined ? "text-kumo-subtle" : ""}>
							{address}
						</span>
					</span>
					{/* Kumo's round button at the small size, 26 px, a larger target than the 14 px it was;
					    its margins give back the 12 px it is larger, so the chip keeps its size. */}
					<Button
						variant="ghost"
						shape="circle"
						size="sm"
						onClick={() =>
							remove(
								address,
								done.filter((_a, at) => at !== index),
							)
						}
						aria-label={t("Remove {name}", { name: address })}
						className="-m-1.5 shrink-0 text-kumo-subtle"
						icon={<XIcon size={10} />}
					/>
				</span>
			))}
			<input
				ref={inputRef}
				id={id}
				type="text"
				role="combobox"
				aria-expanded={open}
				aria-controls={listId}
				aria-autocomplete="list"
				aria-activedescendant={open ? `${listId}-${at}` : undefined}
				autoComplete="off"
				className={`${className} min-w-32 py-1`}
				value={typing}
				required={required && done.length === 0}
				onChange={(event) => type(event.target.value)}
				onKeyDown={onKeyDown}
				onFocus={() => setFocused(true)}
				onBlur={() => {
					setFocused(false);
					stopAsking();
					setOffered([]);
				}}
			/>
			<span className="sr-only" aria-live="polite">
				{said}
			</span>
			<span className="w-full text-xs text-kumo-danger empty:hidden" aria-live="polite">
				{note}
			</span>
			{open && (
				<div
					id={listId}
					role="listbox"
					aria-label={t("Addresses")}
					className="absolute left-0 top-full z-10 mt-1 max-h-60 min-w-64 overflow-auto rounded-lg border border-kumo-line bg-kumo-elevated p-1 shadow-lg"
				>
					{offered.map((one, index) => (
						<div
							key={one.address}
							id={`${listId}-${index}`}
							role="option"
							tabIndex={-1}
							aria-selected={index === at}
							// The field keeps the focus: a press on a suggestion must not blur it first.
							onMouseDown={(event) => {
								event.preventDefault();
								take(one);
							}}
							onMouseEnter={() => setAt(index)}
							className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm text-kumo-default ${
								index === at ? "bg-kumo-tint" : ""
							}`}
						>
							{/* The whole address is always shown; a name stands beside it, never for it. */}
							<span className="min-w-0 flex-1 truncate">
								{one.name !== null && <span className="mr-2 font-medium">{one.name}</span>}
								<span className={one.name !== null ? "text-kumo-subtle" : ""}>{one.address}</span>
							</span>
							{one.id !== null && (
								<Button
									variant="ghost"
									shape="circle"
									size="sm"
									tabIndex={-1}
									title={t("Forget this address (Shift+Delete)")}
									aria-label={t("Forget {address}", { address: one.address })}
									onMouseDown={(event: MouseEvent) => {
										event.preventDefault();
										event.stopPropagation();
										void forget(one);
									}}
									className="-my-1 shrink-0 text-kumo-subtle"
									icon={<XIcon size={12} />}
								/>
							)}
						</div>
					))}
				</div>
			)}
		</div>
	);
}
