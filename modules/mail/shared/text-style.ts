// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The text style a person's new messages start in (ADR-0043): a font, a size and a colour, each
 * a name from a short fixed list, never a CSS value. The names and the literal values the app
 * writes for them are this one table, read by the settings, the editor and its formatting bar,
 * so the three cannot drift. A font is a list of fonts common devices have, ending in a generic
 * family: nothing is shipped or fetched, and the recipient's device shows the font if it has it.
 *
 * A new message starts inside one block marked `data-text-style`, whose `style` holds only the
 * properties chosen, with these values and nothing else. The Worker stores the three choices
 * and never reads them, and never checks or changes a message's markup for them.
 */

/** The attribute that marks the block, without a value. */
export const TEXT_STYLE_MARK = "data-text-style";

/** The fonts, as `font-family` is written for each (decision 5). */
export const TEXT_FONTS = {
	sans: "Arial, Helvetica, sans-serif",
	serif: 'Georgia, "Times New Roman", serif',
	fixed: '"Courier New", Courier, monospace',
	wide: "Verdana, Geneva, sans-serif",
	narrow: '"Arial Narrow", Arial, sans-serif',
} as const;
/** The sizes of the formatting bar, whose "Normal" is no size at all: the default. */
export const TEXT_SIZES = { small: "13px", large: "18px", huge: "26px" } as const;
/** The text colours of the formatting bar, as hex numbers. */
export const TEXT_COLOURS = {
	grey: "#616161",
	red: "#c62828",
	orange: "#ef6c00",
	green: "#2e7d32",
	teal: "#00838f",
	blue: "#1565c0",
	purple: "#6a1b9a",
} as const;

export type TextFont = "default" | keyof typeof TEXT_FONTS;
export type TextSize = "default" | keyof typeof TEXT_SIZES;
export type TextColour = "default" | keyof typeof TEXT_COLOURS;

/** The values of each choice, in the order the settings show them; `default` is none at all. */
export const TEXT_FONT_CHOICES = [
	"default",
	...(Object.keys(TEXT_FONTS) as (keyof typeof TEXT_FONTS)[]),
] as const satisfies readonly TextFont[];
export const TEXT_SIZE_CHOICES = [
	"default",
	...(Object.keys(TEXT_SIZES) as (keyof typeof TEXT_SIZES)[]),
] as const satisfies readonly TextSize[];
export const TEXT_COLOUR_CHOICES = [
	"default",
	...(Object.keys(TEXT_COLOURS) as (keyof typeof TEXT_COLOURS)[]),
] as const satisfies readonly TextColour[];

/** A text style by its names. */
export interface TextStyleNames {
	font: TextFont;
	size: TextSize;
	colour: TextColour;
}
export const NO_TEXT_STYLE: TextStyleNames = {
	font: "default",
	size: "default",
	colour: "default",
};

/** The three properties the block can carry, each with the table it takes its values from. */
const PROPERTIES = [
	["font-family", "font", TEXT_FONTS],
	["font-size", "size", TEXT_SIZES],
	["color", "colour", TEXT_COLOURS],
] as const;

/** The value written for a name of a table, or `null` for `default` or a name it does not have. */
function writtenFor(table: Readonly<Record<string, string>>, name: string): string | null {
	return Object.hasOwn(table, name) ? (table[name] ?? null) : null;
}

/**
 * The `style` of the block for a text style: only the properties chosen, each with its table's
 * literal value, in a fixed order. `""` when nothing is chosen.
 */
export function textStyleCss(style: TextStyleNames): string {
	const parts: string[] = [];
	for (const [property, key, table] of PROPERTIES) {
		const value = writtenFor(table, style[key]);
		if (value !== null) parts.push(`${property}: ${value}`);
	}
	return parts.join("; ");
}

/** The same literal values as properties of an element, for a sample drawn on a screen. */
export function textStyleValues(style: TextStyleNames): {
	fontFamily?: string;
	fontSize?: string;
	color?: string;
} {
	const font = writtenFor(TEXT_FONTS, style.font);
	const size = writtenFor(TEXT_SIZES, style.size);
	const colour = writtenFor(TEXT_COLOURS, style.colour);
	return {
		...(font === null ? {} : { fontFamily: font }),
		...(size === null ? {} : { fontSize: size }),
		...(colour === null ? {} : { color: colour }),
	};
}

/** A list of fonts without its quotes and the spaces around its commas, to compare two by. */
const bareFonts = (fonts: string) =>
	fonts
		.replace(/["']/g, "")
		.split(",")
		.map((one) => one.trim().toLowerCase())
		.join(",");

/**
 * The table's own value for a `font-family` the formatting bar's mark holds, or `null` when it is
 * none of the table's. A browser writes a font list again in its own way (quotes, spaces), so the
 * two are compared without them; what is kept is always the table's value as the table writes it.
 */
export function tableFont(value: string | null | undefined): string | null {
	if (typeof value !== "string" || value.trim() === "") return null;
	const bare = bareFonts(value);
	return Object.values(TEXT_FONTS).find((font) => bareFonts(font) === bare) ?? null;
}

/** Whether a text style chooses anything: otherwise a message has no block. */
export function hasTextStyle(style: TextStyleNames): boolean {
	return textStyleCss(style) !== "";
}

/**
 * The names a block's `style` holds, read back as the app wrote them: a property is known only
 * when it is one of the three and its value is exactly one of its table's. Anything else (another
 * property, another value, a value written another way) is not read, and its name is `default`.
 */
export function textStyleOf(css: string): TextStyleNames {
	const found: TextStyleNames = { ...NO_TEXT_STYLE };
	for (const declaration of css.split(";")) {
		const at = declaration.indexOf(":");
		if (at < 0) continue;
		const property = declaration.slice(0, at).trim().toLowerCase();
		const value = declaration.slice(at + 1).trim();
		for (const [name, key, table] of PROPERTIES) {
			if (name !== property) continue;
			const match = Object.entries(table).find(([, written]) => written === value);
			if (match) Object.assign(found, { [key]: match[0] });
		}
	}
	return found;
}

/**
 * `html` inside the block of a text style, or `html` as it is when nothing is chosen. The block
 * holds what a message begins with; an empty message gets a line to write on.
 */
export function inTextStyle(html: string, style: TextStyleNames): string {
	const css = textStyleCss(style);
	if (css === "") return html;
	return `<div ${TEXT_STYLE_MARK}="" style="${css.replaceAll('"', "&quot;")}">${html === "" ? "<p></p>" : html}</div>`;
}
