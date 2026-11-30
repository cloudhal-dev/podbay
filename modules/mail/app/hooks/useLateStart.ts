// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { type Dispatch, type SetStateAction, useEffect, useRef } from "react";
import { type TextStyleNames, textStyleCss } from "../../shared/index";
import { latest, stillToCome } from "../lib/late-start";
import { startingSignature } from "../lib/signatures";
import { useDisplay } from "./useDisplay";

/** The person's text style as it is now: a change of it applies to messages begun after it. */
export function textStyleNow(): TextStyleNames {
	const { textFont: font, textSize: size, textColour: colour } = useDisplay.getState();
	return { font, size, colour };
}

/**
 * What a message being written starts with that can arrive after it began (`../lib/late-start`):
 * the person's text style, once their choices are read from their account (ADR-0043), and the
 * mailbox's signature, once its settings are read (ADR-0022). Each is put in when it arrives,
 * as if it had been there from the start, unless something was written since. When both arrive
 * at once the style goes first, so the signature lands inside its block; when one comes after
 * the other, the message is taken to have begun with the first, so the second is still put in.
 */
export function useLateStart(
	settings: Parameters<typeof startingSignature>[0],
	setBody: Dispatch<SetStateAction<string>>,
) {
	/** Which signature a message begun before the mailbox's settings starts with, once known. */
	const signatureToCome = useRef<"new" | "answer" | null>(null);
	/** The style a message begun before the person's choices were read began in. */
	const styleToCome = useRef<TextStyleNames | null>(null);
	/** The body the message began with, to tell whether a word of it was written since. */
	const startedWith = useRef("");
	const choicesRead = useDisplay((state) => state.choicesRead);

	useEffect(() => {
		let style: TextStyleNames | undefined;
		const began = styleToCome.current;
		if (began !== null && choicesRead) {
			styleToCome.current = null;
			const now = textStyleNow();
			if (textStyleCss(now) !== textStyleCss(began)) style = now;
		}
		let signature: string | undefined;
		const kind = signatureToCome.current;
		if (kind !== null && settings !== undefined) {
			signatureToCome.current = null;
			signature = startingSignature(settings, kind)?.html;
		}
		if (style === undefined && signature === undefined) return;
		const arrived = { style, signature };
		const before = startedWith.current;
		startedWith.current = latest(before, before, arrived);
		setBody((written) => latest(written, before, arrived));
	}, [settings, choicesRead, setBody]);

	/**
	 * A message begins with `body`, in `style`: what it still waits for is remembered. A draft
	 * waits for nothing (decision 9 of each record).
	 */
	return (body: string, style: TextStyleNames, begins: Parameters<typeof stillToCome>[0]) => {
		const toCome = stillToCome(begins, {
			choices: useDisplay.getState().choicesRead,
			settings: settings !== undefined,
		});
		signatureToCome.current = toCome.signature;
		styleToCome.current = toCome.style ? style : null;
		startedWith.current = body;
	};
}
