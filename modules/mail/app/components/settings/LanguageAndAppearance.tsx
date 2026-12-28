// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useEffect, useRef } from "react";
import { useDisplay } from "../../host";
import { LANGUAGE_NAMES, LANGUAGES, m, t } from "../../i18n/index";
import Row, { Choice } from "./Row";

/**
 * Set when the language was just chosen. The whole app is drawn again in the new language, so
 * the button that was pressed is gone; the new one gets the focus, and the keyboard stays
 * where it was.
 */
let languageJustChosen = false;

/**
 * The two choices that are about the whole app and not about mail: its language and how light
 * it is. They stand in the general settings and in the person's account, as one component.
 */
export default function LanguageAndAppearance() {
	const choices = useDisplay();
	const languageChoice = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!languageJustChosen) return;
		languageJustChosen = false;
		languageChoice.current
			?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
			?.focus();
	}, []);
	return (
		<>
			<Row
				name={t("Language")}
				about={t(
					"The language of Podbay's own words. Mail stays in the language it was written in.",
				)}
			>
				<div ref={languageChoice}>
					<Choice
						legend={t("Language")}
						value={choices.language}
						options={[
							["system", m("As this device")],
							...LANGUAGES.map((language) => [language, LANGUAGE_NAMES[language]] as const),
						]}
						onChange={(language) => {
							languageJustChosen = true;
							choices.choose({ language });
						}}
					/>
				</div>
			</Row>

			<Row name={t("Appearance")} about={t("Light, dark, or whatever this device uses.")}>
				<Choice
					legend={t("Appearance")}
					value={choices.appearance}
					options={[
						["system", m("As this device")],
						["light", m("Light")],
						["dark", m("Dark")],
					]}
					onChange={(appearance) => choices.choose({ appearance })}
				/>
			</Row>
		</>
	);
}
