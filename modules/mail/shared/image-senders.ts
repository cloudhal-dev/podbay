// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Remote images shown always for a sender (ADR-0021): what both sides need. Pure, held by the
 * unit tests.
 *
 * - **"This sender" is one whole address** (decision 3): the one the row of a message keeps as
 *   its sender, the `From` address in lower case, which the block list matches too. Never a
 *   domain, a name or the envelope sender. Anyone can write that address into `From` at a domain
 *   without a strict DMARC policy; what that costs is said and accepted (decision 4).
 * - **Never in Spam** (decision 5): a message in Spam shows no remote image, whatever the list
 *   says. Mail from a blocked sender is filed there, so a sender both blocked and listed shows
 *   nothing.
 * - **Never for a message reported as phishing** (ADR-0034, decision 6): wherever it is, its
 *   remote images load only when the reader turns links and pictures on for it in the app.
 * - **The mailbox decides** (decision 6): `imagesShownFor` is the one function that says whether
 *   a message's remote images are shown, and the Worker puts its answer on the message as
 *   `remote_images: "sender"`. The app allows remote content from the start only when the field
 *   says so; the renderer and the frame's policy are as they were.
 */
import { Folders } from "./folders.ts";
import { isAddress } from "./rules.ts";

/** At most this many addresses in one mailbox, as blocked senders (decision 10). */
export const IMAGE_SENDER_LIMIT = 500;

/** The characters of an address a request may name, as the block list takes. */
const ADDRESS_LENGTH = 320;

/** The codes the routes of this record answer with. */
export const IMAGE_SENDER_CODES = {
	/** The list holds `IMAGE_SENDER_LIMIT` addresses already. */
	limit: "IMAGE_SENDERS_LIMIT",
	/** The address is not on the list. */
	notListed: "NOT_AN_IMAGE_SENDER",
} as const;

/** An address whose remote images are shown. */
export interface ImageSender {
	sender: string;
	created_at: string;
}

/** What `GET …/image-senders` answers: the list, in the order of the addresses. */
export interface ImageSendersAnswer {
	senders: ImageSender[];
}

/** What the answer for a message says when its remote images are shown, and why. */
export const REMOTE_IMAGES_BY_SENDER = "sender" as const;

/** One form of an address, lower case: the form the row of a message keeps its sender in. */
const fold = (text: string): string => text.normalize("NFC").toLowerCase();

/**
 * The address a person gave, as it is stored, or `null` when it is not one whole address. A
 * domain, in either form (`example.com`, `@example.com`), is refused (decision 11).
 */
export function imageSenderOf(raw: unknown): string | null {
	if (typeof raw !== "string" || raw.length > ADDRESS_LENGTH) return null;
	const address = fold(raw.trim());
	return isAddress(address) ? address : null;
}

/**
 * Whether the remote images of a message are shown without being asked (decisions 3, 5 and 6):
 * its place is not Spam, it was not reported as phishing (`reported`, the `phishing` field of
 * its answer: anything but `null` or `undefined` is a mark, ADR-0034), its sender is one whole
 * address, and that address is on the list, exactly. Never a domain, never a part of an address,
 * never a name beside it.
 */
export function imagesShownFor(
	list: readonly string[],
	sender: unknown,
	place: unknown,
	reported: unknown,
): boolean {
	if (reported !== null && reported !== undefined) return false;
	if (place === Folders.SPAM || typeof place !== "string") return false;
	if (typeof sender !== "string") return false;
	const address = fold(sender.trim());
	if (!isAddress(address)) return false;
	return list.some((one) => one === address);
}
