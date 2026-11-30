// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The headers of the app's page, as the shell puts them together (rule S11): the platform's
 * headers (`@podbay/platform/security-headers`) under a content policy that allows the one
 * inline script the page runs, mail's frame sizing script (`MAIL_FRAME_SCRIPT_HASH`). The page's
 * policy and the frame's are one design (hard rule 5): a change to either goes through
 * `test/unit/content-policy.test.ts`.
 *
 * `node scripts/checks/headers.ts --write` writes `headersFile()` to `apps/podbay/public/_headers`, which the
 * Worker never serves itself; `pnpm static headers` fails when the two differ.
 */
import { MAIL_FRAME_SCRIPT_HASH } from "@podbay/mail/shared";
import {
	headersFileOf,
	pageContentPolicyDirectives,
	pageHeaders,
	policyText,
} from "@podbay/platform/security-headers";

/** The content policy of the app's pages, directive by directive. */
export const PAGE_CONTENT_POLICY_DIRECTIVES = pageContentPolicyDirectives(MAIL_FRAME_SCRIPT_HASH);

export const PAGE_CONTENT_POLICY = policyText(PAGE_CONTENT_POLICY_DIRECTIVES);

/** The headers of the app's pages and assets. */
export const PAGE_HEADERS = pageHeaders(PAGE_CONTENT_POLICY);

/** The content of `apps/podbay/public/_headers`. */
export function headersFile(): string {
	return headersFileOf(PAGE_HEADERS);
}
