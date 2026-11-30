// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { Email } from "../types/index";

/**
 * A message as the open conversation shows it before the mailbox has answered for it since it was
 * opened: without `remote_images` (ADR-0021), whatever an older copy kept by the app says.
 *
 * The app keeps what the mailbox answered, and shows that copy at once when a message is opened
 * again. A copy from before the message was reported as phishing (ADR-0034) says neither that it
 * is marked nor that its pictures stay out, and may say that its sender's pictures are shown: drawn
 * from it, the frame would load them for a reported message until the fresh answer came. So the
 * pictures of a sender wait for that answer; everything else of the copy is shown as it is.
 */
export function heldUntilAnswered<T extends Pick<Email, "remote_images">>(
	message: T,
	answered: boolean,
): T {
	if (answered || message.remote_images === undefined) return message;
	const { remote_images: _held, ...rest } = message;
	return rest as T;
}
