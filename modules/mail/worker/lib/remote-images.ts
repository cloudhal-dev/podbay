// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The answer for a message says whether its remote images are shown (ADR-0021, decision 6):
 * `remote_images: "sender"` when `imagesShownFor` says so, and nothing when it does not. Only
 * the routes a person reads a message by (`GET …/emails/:id`, `GET …/threads/:threadId`) put it
 * there: the mailbox's own reads stay as they are, so no tool of the assistant or of MCP is told
 * anything of the list (decision 12), and the handle they get cannot read it either.
 */
import { imagesShownFor, REMOTE_IMAGES_BY_SENDER } from "../../shared/image-senders";

interface ListReader {
	getImageSenders(): Promise<{ sender: string }[]>;
}

/** The messages as they were, each one whose images are shown with the field. */
export async function withRemoteImages<T>(stub: ListReader, messages: readonly T[]): Promise<T[]> {
	if (messages.length === 0) return [...messages];
	const list = (await stub.getImageSenders()).map((one) => one.sender);
	return messages.map((message) => {
		if (typeof message !== "object" || message === null) return message;
		const { sender, folder_id, phishing } = message as {
			sender?: unknown;
			folder_id?: unknown;
			phishing?: unknown;
		};
		// A message reported as phishing never shows them by itself (ADR-0034, decision 6).
		return imagesShownFor(list, sender, folder_id, phishing)
			? { ...message, remote_images: REMOTE_IMAGES_BY_SENDER }
			: message;
	});
}
