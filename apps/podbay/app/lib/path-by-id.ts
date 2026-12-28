// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/** The path with the mailbox's address, wherever a part of it is that, put as its id. */
export function pathById(pathname: string, address: string, id: string): string {
	const named = (part: string) => {
		try {
			return decodeURIComponent(part) === address;
		} catch {
			return false;
		}
	};
	return pathname
		.split("/")
		.map((part) => (named(part) ? id : part))
		.join("/");
}
