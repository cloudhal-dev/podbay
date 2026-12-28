// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The path of a request, written as a template: at`/api/v1/mailboxes/${mailboxId}/emails/${id}`.
 * Every value put in is exactly one segment of the path, whatever it holds, so the path that is
 * asked for is the one written in the code. A `.` or a `..` would be taken as a step by the
 * browser even when it is encoded, and an empty value would name the list it stands in; each
 * becomes a name nothing has. `pnpm static urls` refuses a path of the app made any other way.
 */
export function at(written: TemplateStringsArray, ...named: string[]): string {
	return named.reduce(
		(path, name, n) =>
			`${path}${/^\.{0,2}$/.test(name) ? "_" : encodeURIComponent(name)}${written[n + 1]}`,
		written[0] ?? "",
	);
}
