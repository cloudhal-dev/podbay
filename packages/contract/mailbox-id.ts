// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What names a mailbox in an address of the API and of the app's pages (ADR-0049): its id in the
 * index, `mbx_` and a random UUID in lower case, which says nothing about anyone. A mailbox's
 * e-mail address never stands there, because an address of a page or a request is written to logs
 * and histories nobody asked for.
 */
export const MAILBOX_ID = /^mbx_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whether this is a mailbox's id, by its exact shape. It says nothing about whether one exists. */
export function isMailboxId(value: string | undefined): value is string {
	return value !== undefined && MAILBOX_ID.test(value);
}
