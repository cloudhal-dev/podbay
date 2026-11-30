// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Banner } from "@cloudflare/kumo";
import { WarningOctagonIcon } from "@phosphor-icons/react";
import { formatDetailDate } from "@podbay/i18n/dates";
import { dateLanguage, t } from "../i18n/index";

/**
 * The warning over a message reported as phishing (ADR-0034, decision 4), in the app's colour
 * for danger: when it was reported, that its links and pictures are off, and what phishing is.
 * It is drawn from the mailbox's answer for the message (`phishing`), never from the message.
 * Who reported it is not said (decision 9). "Turn on links and pictures" asks first, in the
 * caller's dialog; "Not phishing" is offered to an owner of the mailbox only (decision 7).
 */
export default function PhishingWarning({
	at,
	turnedOn,
	onTurnOn,
	onNotPhishing,
}: {
	/** When it was reported. */
	at: string;
	/** The reader turned links and pictures on for this message, in this tab. */
	turnedOn: boolean;
	onTurnOn: () => void;
	onNotPhishing?: () => void;
}) {
	return (
		<Banner
			variant="error"
			className="mb-2"
			icon={<WarningOctagonIcon weight="fill" />}
			title={t("Reported as phishing on {date}", { date: formatDetailDate(at, dateLanguage()) })}
			description={
				// The actions stand under the words and wrap, at every width: in Kumo's own slot they
				// stay beside the text, and a phone cuts them off.
				<div>
					<p>
						{turnedOn
							? t("You turned its links and pictures on for now.")
							: t("Its links and pictures are off.")}{" "}
						{t(
							"Phishing is mail that pretends to come from someone you trust, to make you open a link, sign in or pay.",
						)}
					</p>
					{(!turnedOn || onNotPhishing) && (
						<div className="mt-2 flex flex-wrap gap-2">
							{!turnedOn && (
								<Banner.Action onClick={onTurnOn}>{t("Turn on links and pictures")}</Banner.Action>
							)}
							{onNotPhishing && (
								<Banner.Action variant="ghost" onClick={onNotPhishing}>
									{t("Not phishing")}
								</Banner.Action>
							)}
						</div>
					)}
				</div>
			}
		/>
	);
}
