// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Downloading an export (ADR-0032, decision 12). An archive can be many gigabytes, so the app
 * never holds it: it posts a form from its own page, and the browser writes the answer to disk
 * as it arrives, because the Worker answers it as an attachment. The page's policy lets a form
 * post only to the app itself (`form-action 'self'`, `packages/platform/security-headers.ts`), and the guard
 * takes the POST only from the app's own origin.
 *
 * Before the form is posted, the same route is asked in JSON whether the download would be
 * served (`api.checkExportDownload`), through `useFreshProof()`: a request for fresh proof is then
 * answered in the app's own dialog, and the form is posted only when the answer is yes.
 */
import { exportDownloadPath } from "../services/api";

/** Posts the download form. The page stays where it is: the answer is a file. */
export function postExportDownload(mailboxId: string, exportId: string): void {
	const form = document.createElement("form");
	form.method = "post";
	form.action = exportDownloadPath(mailboxId, exportId);
	form.enctype = "application/x-www-form-urlencoded";
	form.hidden = true;
	// One field, so the body says what it is; the Worker reads its type and nothing of it.
	const field = document.createElement("input");
	field.type = "hidden";
	field.name = "download";
	field.value = "1";
	form.appendChild(field);
	document.body.appendChild(form);
	form.submit();
	// Taken away once the browser has taken the post in hand.
	setTimeout(() => form.remove(), 0);
}
