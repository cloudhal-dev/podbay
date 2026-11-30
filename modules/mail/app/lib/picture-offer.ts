// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Which attached pictures the app offers to show (ADR-0028, decision 3), asked when a message is
 * read. What draws one, and the check of its bytes, are in `./pictures.ts`, loaded when a
 * picture is first shown, so they are not part of the app's first load (rule D13).
 */
import { attachmentRisk, Folders, isShowableImage } from "../../shared/index";
import type { Attachment } from "../types/index";

/** The largest picture the app offers to show (ADR-0028, decision 3). */
export const MAX_SHOWN_PICTURE_BYTES = 20 * 1024 * 1024;

/**
 * Whether a file gets "Show" beside its download (ADR-0028, decisions 3 and 8). `folderId` is
 * the place of the message the file belongs to; a message whose place is not known is not
 * known to be outside Spam, and offers nothing.
 */
export function offersShow(
	attachment: Pick<Attachment, "filename" | "mimetype" | "size">,
	folderId: string | null | undefined,
): boolean {
	return (
		typeof folderId === "string" &&
		folderId !== "" &&
		folderId !== Folders.SPAM &&
		isShowableImage(attachment.mimetype) &&
		attachmentRisk(attachment) === null &&
		Number.isInteger(attachment.size) &&
		attachment.size > 0 &&
		attachment.size <= MAX_SHOWN_PICTURE_BYTES
	);
}
