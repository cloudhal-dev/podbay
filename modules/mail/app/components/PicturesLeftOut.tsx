// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button } from "@cloudflare/kumo";
import { XIcon } from "@phosphor-icons/react";
import type { PictureLeft, PictureLeftReason } from "../hooks/useDraftPictures";
import { m, t } from "../i18n/index";
import "../lib/picture-words";

/**
 * Why a picture did not go into the text (ADR-0044, decision 13): one line each, under the text.
 * A picture pasted without a name is "A picture".
 */
const PICTURE_LEFT: Readonly<Record<PictureLeftReason, string>> = {
	kind: m("{name} was left out: only a PNG, JPEG, GIF or WebP picture goes into the text."),
	size: m("{name} was left out: a picture in the text can be 2 MB at most."),
	total: m("{name} was left out: the pictures in the text can be 8 MB together."),
	room: m("{name} was left out: the message carries no more files."),
	failed: m("{name} could not be put into the text. Try again."),
	carried: m("{name} was not carried over into the text."),
	remote: m("A picture from the web was left out: only pictures you paste or choose go in."),
	unreadable: m("A picture that could not be read was left out."),
};

/**
 * The lines under the text of a message that say what of a paste, a drop, a choice or an answer
 * did not go into the text, each with "Attach it instead" when the file would fit as one. Loaded
 * the first time there is such a line, so it is not part of the app's first load (rule D13).
 */
export default function PicturesLeftOut({
	left,
	attachInstead,
	dismiss,
}: {
	left: readonly PictureLeft[];
	attachInstead: (left: PictureLeft) => void;
	dismiss: (key: string) => void;
}) {
	return (
		<ul
			aria-label={t("Pictures that were left out")}
			className="m-0 shrink-0 list-none space-y-0.5 border-t border-kumo-line px-3 pt-2 text-xs text-kumo-warning"
		>
			{left.map((one) => (
				<li key={one.key} className="flex flex-wrap items-center gap-x-2">
					<span>{t(PICTURE_LEFT[one.reason], { name: one.name ?? t("A picture") })}</span>
					{one.file !== null && (
						<Button
							variant="ghost"
							size="xs"
							onClick={() => attachInstead(one)}
							className="-my-0.5 -ml-1.5 text-kumo-default underline"
						>
							{t("Attach it instead")}
						</Button>
					)}
					<Button
						variant="ghost"
						shape="square"
						size="xs"
						onClick={() => dismiss(one.key)}
						aria-label={t("Dismiss")}
						icon={<XIcon size={12} />}
						className="-my-0.5 text-kumo-subtle"
					/>
				</li>
			))}
		</ul>
	);
}
