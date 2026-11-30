// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Select } from "@cloudflare/kumo";
import {
	hasTextStyle,
	TEXT_COLOUR_CHOICES,
	TEXT_FONT_CHOICES,
	TEXT_SIZE_CHOICES,
	type TextColour,
	type TextFont,
	type TextSize,
	textStyleValues,
} from "../../../shared/index";
import { useDisplay } from "../../hooks/useDisplay";
import { t } from "../../i18n/index";
import { COLOUR_WORDS, FONT_WORDS, SIZE_WORDS } from "../../lib/text-style-words";
import Row from "./Row";

/** The items of one list: "Default" first, then the names of the table in the app's words. */
function itemsOf<N extends string>(
	names: readonly N[],
	words: Readonly<Record<Exclude<N, "default">, string>>,
): { label: string; value: N }[] {
	return names.map((name) => ({
		label: name === "default" ? t("Default") : t(words[name as Exclude<N, "default">]),
		value: name,
	}));
}

/**
 * The text style a person's new messages start in (ADR-0043, decisions 11 and 12): a font, a
 * size and a colour, each from its fixed list with its own "Default", a line of sample text drawn
 * in the chosen style with the table's literal values on the page's own background, and one
 * button that takes all three back to the default in one change. Kept with the person's account.
 */
export default function TextStyleSetting() {
	const choices = useDisplay();
	const style = { font: choices.textFont, size: choices.textSize, colour: choices.textColour };
	return (
		<Row
			name={t("Text of new messages")}
			about={t(
				"The font, size and colour a new message and an answer start in. A message already begun keeps its own.",
			)}
		>
			<div className="grid gap-3 sm:grid-cols-3">
				<Select
					label={t("Font")}
					value={choices.textFont}
					onValueChange={(font) => choices.choose({ textFont: font as TextFont })}
					items={itemsOf(TEXT_FONT_CHOICES, FONT_WORDS)}
				/>
				<Select
					label={t("Size")}
					value={choices.textSize}
					onValueChange={(size) => choices.choose({ textSize: size as TextSize })}
					items={itemsOf(TEXT_SIZE_CHOICES, SIZE_WORDS)}
				/>
				<Select
					label={t("Colour")}
					value={choices.textColour}
					onValueChange={(colour) => choices.choose({ textColour: colour as TextColour })}
					items={itemsOf(TEXT_COLOUR_CHOICES, COLOUR_WORDS)}
				/>
			</div>
			<p
				data-text-sample=""
				className="m-0 mt-3 rounded-md border border-kumo-line bg-kumo-base p-3"
				style={textStyleValues(style)}
			>
				{t("This is how a new message begins.")}
			</p>
			<p className="m-0 mt-2 text-xs text-kumo-subtle">
				{t(
					"The recipient's device shows the font if it has it, and a font of the same family otherwise.",
				)}
			</p>
			<Button
				variant="secondary"
				className="mt-3"
				disabled={!hasTextStyle(style)}
				onClick={() =>
					choices.choose({ textFont: "default", textSize: "default", textColour: "default" })
				}
			>
				{t("Back to the default style")}
			</Button>
		</Row>
	);
}
