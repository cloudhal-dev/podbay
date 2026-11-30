// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useConfirm } from "@podbay/ui/confirm";
import { useState } from "react";
import { t } from "../i18n/index";
import { useBodyWithInlineImages } from "../lib/attachments";
import type { Email } from "../types/index";
import EmailIframe from "./EmailIframe";
import type { MessageActions } from "./email-panel/MessageHeader";
import PhishingWarning from "./PhishingWarning";

/**
 * A message's body in the mail frame, with the images the message embeds. Its remote images are
 * shown from the start only when the mailbox's answer for it says so (ADR-0021, decision 6).
 *
 * A message the answer says was reported as phishing (ADR-0034) opens under a warning, with its
 * links and pictures off, whoever sent it. The reader may turn both on, after the app asks, for
 * this message while it is open here: the choice lives in this component and nowhere else, so
 * closing the message, or a reload, turns them off again.
 */
export default function MessageBody({
	email,
	mailboxId,
	autoSize,
	actions,
}: {
	email: Pick<Email, "id" | "body" | "attachments" | "remote_images" | "phishing">;
	mailboxId: string | undefined;
	autoSize?: boolean;
	/** What the bar over the remote images offers about the sender: an owner's, or nothing. */
	actions?: Pick<MessageActions, "onAlwaysShowImages" | "onStopShowingImages" | "onNotPhishing">;
}) {
	const body = useBodyWithInlineImages(email.body || "", mailboxId, email.id, email.attachments);
	const confirm = useConfirm();
	/** The message whose links and pictures the reader turned on. */
	const [turnedOnFor, setTurnedOnFor] = useState<string | null>(null);
	const reported = email.phishing ?? null;
	const turnedOn = reported !== null && turnedOnFor === email.id;

	async function turnOn() {
		const sure = await confirm({
			title: t("Turn on links and pictures?"),
			body: t(
				"This message was reported as phishing. Its links may lead to a page that asks for a password or a payment, and its pictures tell the sender that you opened it. They stay on only while this message is open here.",
			),
			action: t("Turn them on"),
			destructive: true,
		});
		if (sure) setTurnedOnFor(email.id);
	}

	return (
		<>
			{reported !== null && (
				<PhishingWarning
					at={reported.at}
					turnedOn={turnedOn}
					onTurnOn={() => void turnOn()}
					onNotPhishing={actions?.onNotPhishing}
				/>
			)}
			<EmailIframe
				body={body}
				autoSize={autoSize}
				shownForSender={reported === null && email.remote_images === "sender"}
				onAlwaysShow={reported === null ? actions?.onAlwaysShowImages : undefined}
				onStopShowing={reported === null ? actions?.onStopShowingImages : undefined}
				reported={reported === null ? undefined : turnedOn ? "on" : "off"}
			/>
		</>
	);
}
