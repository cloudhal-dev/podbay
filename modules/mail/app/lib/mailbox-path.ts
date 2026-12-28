// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The id of the mailbox a page's path shows (ADR-0049), or `null` on a page outside any mailbox.
 * A message put aside is opened again only on a page of its own mailbox (ADR-0038).
 */
export function mailboxOfPath(pathname: string): string | null {
	return /^\/mailbox\/([^/]+)(?:\/|$)/.exec(pathname)?.[1] ?? null;
}
