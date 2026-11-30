// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The value of `:name` in `pattern` for this path. The guard runs as middleware on `/api/*`,
 * where the router has not bound the parameters of the route that will handle the request. In a
 * file of its own so that it is tested without loading the guard, which reaches mail's Worker.
 */
export function pathParam(pattern: string, pathname: string, name: string): string | undefined {
	const index = pattern.split("/").indexOf(`:${name}`);
	if (index === -1) return undefined;
	const segment = pathname.split("/")[index];
	if (segment === undefined) return undefined;
	try {
		return decodeURIComponent(segment);
	} catch {
		return undefined;
	}
}
