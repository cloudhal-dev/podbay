// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, DropdownMenu, Tooltip } from "@cloudflare/kumo";
import {
	ArrowClockwiseIcon,
	ArrowCounterClockwiseIcon,
	DotsThreeVerticalIcon,
	HighlighterIcon,
	ImageIcon,
	LinkBreakIcon,
	LinkSimpleIcon,
	ListBulletsIcon,
	ListNumbersIcon,
	MinusIcon,
	QuotesIcon,
	TextAaIcon,
	TextAlignCenterIcon,
	TextAlignLeftIcon,
	TextAlignRightIcon,
	TextAUnderlineIcon,
	TextBIcon,
	TextIndentIcon,
	TextItalicIcon,
	TextOutdentIcon,
	TextStrikethroughIcon,
	TextTIcon,
	TextTSlashIcon,
	TextUnderlineIcon,
} from "@phosphor-icons/react";
import { type ChainedCommands, type Editor, useEditorState } from "@tiptap/react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { TEXT_COLOURS, TEXT_FONTS, TEXT_SIZES } from "../../../shared/index";
import { m, t } from "../../i18n/index";
import { entriesInRow } from "../../lib/bar-room";
import { COLOUR_WORDS, FONT_WORDS, SIZE_WORDS } from "../../lib/text-style-words";

/**
 * What a message is written with. Mail is read in many programs, so every choice here is
 * written into the message as plain markup with literal values: a size in pixels, a colour as
 * a hex number, a font as a list of fonts that ends in a generic family. Nothing of the app's own
 * theme goes out with a message. The fonts, the sizes and the colours are the table a new
 * message's text style is chosen from (ADR-0043), so the bar and the settings cannot drift.
 */
const SIZES: readonly (readonly [string, string | null])[] = [
	[SIZE_WORDS.small, TEXT_SIZES.small],
	[m("Normal"), null],
	[SIZE_WORDS.large, TEXT_SIZES.large],
	[SIZE_WORDS.huge, TEXT_SIZES.huge],
];
const FONTS = (Object.keys(FONT_WORDS) as (keyof typeof FONT_WORDS)[]).map(
	(name) => [FONT_WORDS[name], TEXT_FONTS[name]] as const,
);
const COLOURS = (Object.keys(COLOUR_WORDS) as (keyof typeof COLOUR_WORDS)[]).map(
	(name) => [COLOUR_WORDS[name], TEXT_COLOURS[name]] as const,
);
const HIGHLIGHTS: readonly (readonly [string, string])[] = [
	[m("Yellow"), "#fff59d"],
	[m("Orange"), "#ffcc80"],
	[m("Red"), "#ef9a9a"],
	[m("Green"), "#a5d6a7"],
	[m("Blue"), "#90caf9"],
	[m("Purple"), "#ce93d8"],
];
const ALIGNMENTS = [
	["left", m("Align left"), TextAlignLeftIcon],
	["center", m("Align centre"), TextAlignCenterIcon],
	["right", m("Align right"), TextAlignRightIcon],
] as const;

/** One button of the bar: an icon with a name, lit while what it does holds for the selection. */
function Tool({
	name,
	icon,
	on = false,
	disabled = false,
	hint,
	onClick,
}: {
	name: string;
	icon: ReactNode;
	on?: boolean;
	disabled?: boolean;
	/** A line beside the name, when the name alone does not say what the button does. */
	hint?: string;
	onClick: () => void;
}) {
	return (
		<Tooltip content={hint ?? name} side="bottom" asChild>
			<Button
				variant={on ? "secondary" : "ghost"}
				shape="square"
				size="sm"
				icon={icon}
				onClick={onClick}
				disabled={disabled}
				aria-label={name}
			/>
		</Tooltip>
	);
}

/**
 * A button of the bar that opens a short list of choices. When the list closes, the cursor
 * goes back into the text, not to the button, so writing goes on where it was.
 */
function ToolMenu({
	name,
	icon,
	text,
	children,
}: {
	name: string;
	icon: ReactNode;
	/** The element the text is written in. */
	text: () => HTMLElement;
	children: ReactNode;
}) {
	return (
		<DropdownMenu>
			<DropdownMenu.Trigger
				render={
					<Button
						variant="ghost"
						shape="square"
						size="sm"
						icon={icon}
						aria-label={name}
						title={name}
					/>
				}
			/>
			<DropdownMenu.Portal>
				<DropdownMenu.Positioner>
					<DropdownMenu.Popup finalFocus={text}>{children}</DropdownMenu.Popup>
				</DropdownMenu.Positioner>
			</DropdownMenu.Portal>
		</DropdownMenu>
	);
}

const Swatch = ({ colour }: { colour: string }) => (
	<span
		aria-hidden="true"
		className="mr-2 inline-block h-3 w-3 rounded-full border border-kumo-line align-middle"
		style={{ backgroundColor: colour }}
	/>
);
const Gap = () => <div data-separator="" className="mx-1 h-5 w-px shrink-0 bg-kumo-fill" />;

/** An icon of the bar: drawn at the bar's size in the row, and at the menu's in More. */
type ToolIcon = typeof TextBIcon;

/** One entry of the bar, as the row draws it and as More lists it when the row has no room. */
type Entry =
	| { readonly kind: "gap"; readonly key: string }
	| {
			readonly kind: "tool";
			readonly key: string;
			readonly name: string;
			readonly icon: ToolIcon;
			/** A line beside the name, when the name alone does not say what the button does. */
			readonly hint?: string;
			readonly on?: boolean;
			readonly disabled?: boolean;
			/** What it does to the text, on the chain it is given. */
			readonly does?: (chain: ChainedCommands) => ChainedCommands;
			/** What it does instead when it asks for something first: a dialog, a file. */
			readonly asks?: () => void;
	  }
	| {
			readonly kind: "menu";
			readonly key: string;
			readonly name: string;
			readonly icon: ToolIcon;
			/** Its choices: the same items in the row's menu and in More's. */
			readonly choices: ReactNode;
	  };

/**
 * The formatting bar above the text of a message. It stays one row, whatever room it has: what
 * does not fit goes, from the end and in the same order, into More at the right, each entry
 * with its name, so a narrow window, a phone and an answer under its conversation keep their
 * room for the text. With room for everything there is no More, and the bar is as it was.
 */
export default function Toolbar({
	editor,
	onLink,
	onPicture,
}: {
	editor: Editor;
	onLink: () => void;
	/** Opens the choice of a picture to put in the text (ADR-0044); none for a signature. */
	onPicture?: () => void;
}) {
	const run = () => editor.chain().focus();
	// A choice from a menu does not ask for the cursor itself: the menu gives it back to the text
	// when it closes (`finalFocus`). Asked for twice, the second one arrived a moment later and, on
	// a slow machine, closed the next menu a person had already opened.
	const pick = () => editor.chain();
	const text = () => editor.view.dom;
	// The editor does not draw the bar again by itself: what the bar shows of the selection is
	// read here, and the bar is drawn again when one of these changes.
	const at = useEditorState({
		editor,
		selector: ({ editor: now }) => ({
			bold: now.isActive("bold"),
			italic: now.isActive("italic"),
			underline: now.isActive("underline"),
			strike: now.isActive("strike"),
			ordered: now.isActive("orderedList"),
			bullets: now.isActive("bulletList"),
			quote: now.isActive("blockquote"),
			link: now.isActive("link"),
			align: ALIGNMENTS.findIndex(([value]) => now.isActive({ textAlign: value })),
			canUndo: now.can().undo(),
			canRedo: now.can().redo(),
			canLift: now.can().liftListItem("listItem"),
			canSink: now.can().sinkListItem("listItem"),
		}),
	});
	const AlignIcon = (ALIGNMENTS[at.align] ?? ALIGNMENTS[0])[2];

	const entries: Entry[] = [
		{
			kind: "tool",
			key: "undo",
			name: t("Undo"),
			icon: ArrowCounterClockwiseIcon,
			disabled: !at.canUndo,
			does: (chain) => chain.undo(),
		},
		{
			kind: "tool",
			key: "redo",
			name: t("Redo"),
			icon: ArrowClockwiseIcon,
			disabled: !at.canRedo,
			does: (chain) => chain.redo(),
		},
		{ kind: "gap", key: "after-history" },
		{
			kind: "menu",
			key: "size",
			name: t("Size"),
			icon: TextAaIcon,
			choices: SIZES.map(([name, size]) => (
				<DropdownMenu.Item
					key={name}
					onClick={() => (size ? pick().setFontSize(size).run() : run().unsetFontSize().run())}
				>
					<span style={{ fontSize: size ?? undefined }}>{t(name)}</span>
				</DropdownMenu.Item>
			)),
		},
		{
			kind: "menu",
			key: "font",
			name: t("Font"),
			icon: TextTIcon,
			choices: (
				<>
					<DropdownMenu.Item onClick={() => pick().unsetFontFamily().run()}>
						{t("Usual font")}
					</DropdownMenu.Item>
					{FONTS.map(([name, font]) => (
						<DropdownMenu.Item key={font} onClick={() => pick().setFontFamily(font).run()}>
							<span style={{ fontFamily: font }}>{t(name)}</span>
						</DropdownMenu.Item>
					))}
				</>
			),
		},
		{
			kind: "tool",
			key: "bold",
			name: t("Bold"),
			icon: TextBIcon,
			on: at.bold,
			does: (chain) => chain.toggleBold(),
		},
		{
			kind: "tool",
			key: "italic",
			name: t("Italic"),
			icon: TextItalicIcon,
			on: at.italic,
			does: (chain) => chain.toggleItalic(),
		},
		{
			kind: "tool",
			key: "underline",
			name: t("Underline"),
			icon: TextUnderlineIcon,
			on: at.underline,
			does: (chain) => chain.toggleUnderline(),
		},
		{
			kind: "menu",
			key: "colour",
			name: t("Text colour"),
			icon: TextAUnderlineIcon,
			choices: (
				<>
					<DropdownMenu.Item onClick={() => pick().unsetColor().run()}>
						{t("Usual colour")}
					</DropdownMenu.Item>
					{COLOURS.map(([name, colour]) => (
						<DropdownMenu.Item key={colour} onClick={() => pick().setColor(colour).run()}>
							<Swatch colour={colour} />
							{t(name)}
						</DropdownMenu.Item>
					))}
				</>
			),
		},
		{
			kind: "menu",
			key: "highlight",
			name: t("Highlight"),
			icon: HighlighterIcon,
			choices: (
				<>
					<DropdownMenu.Item onClick={() => pick().unsetHighlight().run()}>
						{t("No highlight")}
					</DropdownMenu.Item>
					{HIGHLIGHTS.map(([name, colour]) => (
						<DropdownMenu.Item
							key={colour}
							onClick={() => pick().setHighlight({ color: colour }).run()}
						>
							<Swatch colour={colour} />
							{t(name)}
						</DropdownMenu.Item>
					))}
				</>
			),
		},
		{ kind: "gap", key: "after-text" },
		{
			kind: "menu",
			key: "align",
			name: t("Align"),
			icon: AlignIcon,
			choices: ALIGNMENTS.map(([value, name, Icon]) => (
				<DropdownMenu.Item key={value} icon={Icon} onClick={() => pick().setTextAlign(value).run()}>
					{t(name)}
				</DropdownMenu.Item>
			)),
		},
		{
			kind: "tool",
			key: "ordered",
			name: t("Numbered list"),
			icon: ListNumbersIcon,
			on: at.ordered,
			does: (chain) => chain.toggleOrderedList(),
		},
		{
			kind: "tool",
			key: "bullets",
			name: t("Bullet list"),
			icon: ListBulletsIcon,
			on: at.bullets,
			does: (chain) => chain.toggleBulletList(),
		},
		{
			kind: "tool",
			key: "lift",
			name: t("Indent less"),
			icon: TextOutdentIcon,
			disabled: !at.canLift,
			does: (chain) => chain.liftListItem("listItem"),
		},
		{
			kind: "tool",
			key: "sink",
			name: t("Indent more"),
			icon: TextIndentIcon,
			disabled: !at.canSink,
			does: (chain) => chain.sinkListItem("listItem"),
		},
		{ kind: "gap", key: "after-blocks" },
		{
			kind: "tool",
			key: "quote",
			name: t("Blockquote"),
			icon: QuotesIcon,
			on: at.quote,
			does: (chain) => chain.toggleBlockquote(),
		},
		{
			kind: "tool",
			key: "strike",
			name: t("Strikethrough"),
			icon: TextStrikethroughIcon,
			on: at.strike,
			does: (chain) => chain.toggleStrike(),
		},
		{ kind: "tool", key: "link", name: t("Link"), icon: LinkSimpleIcon, on: at.link, asks: onLink },
	];
	if (at.link) {
		entries.push({
			kind: "tool",
			key: "unlink",
			name: t("Remove link"),
			icon: LinkBreakIcon,
			does: (chain) => chain.unsetLink(),
		});
	}
	if (onPicture) {
		// A picture leaves as it was given, like an attached file (ADR-0044, question 5).
		entries.push({
			kind: "tool",
			key: "picture",
			name: t("Picture"),
			hint: t("Picture, sent as it is: its file may say where a photo was taken."),
			icon: ImageIcon,
			asks: onPicture,
		});
	}
	entries.push(
		{
			kind: "tool",
			key: "rule",
			name: t("Horizontal rule"),
			icon: MinusIcon,
			does: (chain) => chain.setHorizontalRule(),
		},
		{
			kind: "tool",
			key: "clear",
			name: t("Remove formatting"),
			icon: TextTSlashIcon,
			does: (chain) => chain.unsetAllMarks().clearNodes().unsetTextAlign(),
		},
	);

	const { bar, count } = useRoom(entries);
	// More begins with an entry, never with a line between groups.
	const rest = entries.slice(count);
	const inMore = rest.slice(
		Math.max(
			0,
			rest.findIndex((entry) => entry.kind !== "gap"),
		),
	);
	/** Set when an entry of More asks for a dialog, which then takes the focus, not the text. */
	const asking = useRef(false);
	/** More is held open by the bar, so a choice in a menu inside it can close it (below). */
	const [moreOpen, setMoreOpen] = useState(false);

	return (
		<div
			ref={bar}
			role="toolbar"
			aria-label={t("Formatting")}
			className="flex min-w-0 shrink-0 items-center gap-0.5 overflow-hidden border-b border-kumo-line bg-kumo-recessed px-2 py-1.5"
		>
			{entries.slice(0, count).map((entry) => {
				if (entry.kind === "gap") return <Gap key={entry.key} />;
				const Icon = entry.icon;
				if (entry.kind === "menu") {
					return (
						<ToolMenu key={entry.key} name={entry.name} icon={<Icon size={16} />} text={text}>
							{entry.choices}
						</ToolMenu>
					);
				}
				return (
					<Tool
						key={entry.key}
						name={entry.name}
						hint={entry.hint}
						icon={<Icon size={16} />}
						on={entry.on}
						disabled={entry.disabled}
						onClick={() => (entry.asks ? entry.asks() : entry.does?.(run()).run())}
					/>
				);
			})}
			{inMore.length > 0 && (
				<DropdownMenu
					open={moreOpen}
					onOpenChange={setMoreOpen}
					onOpenChangeComplete={(open) => {
						// When More has closed, the text takes the focus back if it was left nowhere or
						// on the bar; a dialog, another open menu or a field outside the bar that took
						// the focus keeps it. It looks a frame later, once every menu that closed has
						// given its focus back.
						if (open) return;
						requestAnimationFrame(() => {
							const now = document.activeElement;
							const lost = now === null || now === document.body || !now.isConnected;
							const onBar =
								now instanceof HTMLElement &&
								bar.current?.contains(now) === true &&
								now.getAttribute("aria-expanded") !== "true";
							if (lost || onBar) text().focus();
						});
					}}
				>
					<DropdownMenu.Trigger
						render={
							<Button
								variant="ghost"
								shape="square"
								size="sm"
								icon={<DotsThreeVerticalIcon size={16} weight="bold" />}
								aria-label={t("More")}
								title={t("More")}
								className="shrink-0"
							/>
						}
					/>
					<DropdownMenu.Portal>
						<DropdownMenu.Positioner>
							<DropdownMenu.Popup
								finalFocus={() => {
									// A dialog asked for from More keeps the focus it takes.
									if (!asking.current) return text();
									asking.current = false;
									return false;
								}}
							>
								{inMore.map((entry) => {
									if (entry.kind === "gap") return <DropdownMenu.Separator key={entry.key} />;
									if (entry.kind === "menu") {
										return (
											<DropdownMenu.Sub key={entry.key}>
												<DropdownMenu.SubTrigger icon={entry.icon}>
													{entry.name}
												</DropdownMenu.SubTrigger>
												<DropdownMenu.SubContent
													onClick={(event) => {
														// A choice in a menu inside More did not close More: it stayed
														// open with the focus in it. The choice closes it here.
														if (
															event.target instanceof Element &&
															event.target.closest('[role^="menuitem"]') !== null
														) {
															setMoreOpen(false);
														}
													}}
												>
													{entry.choices}
												</DropdownMenu.SubContent>
											</DropdownMenu.Sub>
										);
									}
									return (
										<DropdownMenu.Item
											key={entry.key}
											icon={entry.icon}
											selected={entry.on}
											disabled={entry.disabled}
											onClick={() => {
												if (entry.asks) {
													asking.current = true;
													entry.asks();
												} else entry.does?.(pick()).run();
											}}
										>
											{entry.name}
										</DropdownMenu.Item>
									);
								})}
							</DropdownMenu.Popup>
						</DropdownMenu.Positioner>
					</DropdownMenu.Portal>
				</DropdownMenu>
			)}
		</div>
	);
}

/**
 * How many entries of the bar stand in its row, kept up to date as the bar's room changes. The
 * widths are read from the row as it is drawn (every button of the bar is one size, every
 * separator another) before the browser paints, so the bar is never seen on two rows.
 */
function useRoom(entries: readonly Entry[]) {
	const bar = useRef<HTMLDivElement>(null);
	const [count, setCount] = useState(entries.length);
	/** The width of a button, of a separator with its margins, and of the space between two. */
	const seen = useRef({ button: 0, separator: 0, between: 0 });
	const shape = entries.map((entry) => (entry.kind === "gap" ? "|" : "o")).join("");
	useLayoutEffect(() => {
		const element = bar.current;
		if (element === null) return;
		const measure = () => {
			const style = getComputedStyle(element);
			const room =
				element.clientWidth -
				Number.parseFloat(style.paddingLeft) -
				Number.parseFloat(style.paddingRight);
			if (!(room > 0)) return;
			const sizes = seen.current;
			sizes.between = Number.parseFloat(style.columnGap) || 0;
			for (const child of element.children) {
				const width = child.getBoundingClientRect().width;
				if (width <= 0) continue;
				if (!child.hasAttribute("data-separator")) {
					sizes.button = width;
					continue;
				}
				const margins = getComputedStyle(child);
				sizes.separator =
					width + Number.parseFloat(margins.marginLeft) + Number.parseFloat(margins.marginRight);
			}
			if (sizes.button === 0) return;
			const widths = [...shape].map((kind) =>
				kind === "|" ? { width: sizes.separator, separator: true } : { width: sizes.button },
			);
			setCount(entriesInRow(widths, room, sizes.button, sizes.between));
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, [shape]);
	return { bar, count };
}
