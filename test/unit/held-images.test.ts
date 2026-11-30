// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: a copy of a message the app kept from before it was opened again may predate a report
 * as phishing (ADR-0034, decision 6; boundary B2). Until the mailbox has answered for it since, the
 * frame is not told that its sender's pictures are shown.
 */
import { describe, expect, it } from "vitest";
import { heldUntilAnswered } from "../../modules/mail/app/lib/held-images";

const kept = { id: "m1", subject: "Your password expires", remote_images: "sender" as const };

describe("a sender's pictures wait for the mailbox's answer", () => {
	it("a kept copy shown before the answer does not say they are shown", () => {
		const held = heldUntilAnswered(kept, false);
		expect(held.remote_images).toBeUndefined();
		expect("remote_images" in held).toBe(false);
		// Everything else of the copy is shown as it is.
		expect(held).toEqual({ id: "m1", subject: "Your password expires" });
	});

	it("once the mailbox answered, the answer says what it says", () => {
		expect(heldUntilAnswered(kept, true)).toBe(kept);
	});

	it("a message whose pictures were not shown is left as it is, answered or not", () => {
		const plain: { id: string; subject: string; remote_images?: "sender" } = {
			id: "m2",
			subject: "Hello",
		};
		expect(heldUntilAnswered(plain, false)).toBe(plain);
	});
});
