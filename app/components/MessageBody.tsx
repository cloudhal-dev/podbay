// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useBodyWithInlineImages } from "~/lib/attachments";
import type { Email } from "~/types";
import EmailIframe from "./EmailIframe";
import type { MessageActions } from "./email-panel/MessageHeader";

/**
 * A message's body in the mail frame, with the images the message embeds. Its remote images are
 * shown from the start only when the mailbox's answer for it says so (ADR-0021, decision 6).
 */
export default function MessageBody({
	email,
	mailboxId,
	autoSize,
	actions,
}: {
	email: Pick<Email, "id" | "body" | "attachments" | "remote_images">;
	mailboxId: string | undefined;
	autoSize?: boolean;
	/** What the bar over the remote images offers about the sender: an owner's, or nothing. */
	actions?: Pick<MessageActions, "onAlwaysShowImages" | "onStopShowingImages">;
}) {
	const body = useBodyWithInlineImages(email.body || "", mailboxId, email.id, email.attachments);
	return (
		<EmailIframe
			body={body}
			autoSize={autoSize}
			shownForSender={email.remote_images === "sender"}
			onAlwaysShow={actions?.onAlwaysShowImages}
			onStopShowing={actions?.onStopShowingImages}
		/>
	);
}
