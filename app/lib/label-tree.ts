// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/** Labels shown as a tree: a `/` in a name puts a label under the label named before it. */

export interface Placed<T> {
	item: T;
	/** How many labels it is under. */
	depth: number;
	/** Its name without the part its parent already says. */
	short: string;
	/** Whether another label is under it, so it can be folded. */
	branch: boolean;
}

const key = (name: string) => name.toLowerCase();

/** Names compared part by part, so a label's children follow it directly. */
function byPath(a: string, b: string): number {
	const left = a.split("/");
	const right = b.split("/");
	for (let at = 0; at < Math.min(left.length, right.length); at++) {
		const order = (left[at] ?? "").localeCompare(right[at] ?? "", undefined, {
			sensitivity: "base",
		});
		if (order !== 0) return order;
	}
	return left.length - right.length;
}

/**
 * The labels in the order of a tree, each with its depth. A label is under the longest label
 * whose name, followed by a slash, starts its own; where no such label exists it stands at the
 * top with its whole name, so nothing is hidden behind a parent that is not there.
 */
export function labelTree<T extends { name: string }>(labels: readonly T[]): Placed<T>[] {
	const names = new Set(labels.map((label) => key(label.name)));
	const depths = new Map<string, number>();
	const parents = new Set<string>();
	const placed = [...labels]
		.sort((a, b) => byPath(a.name, b.name))
		.map((item) => {
			const parts = item.name.split("/");
			for (let count = parts.length - 1; count > 0; count--) {
				const parent = key(parts.slice(0, count).join("/"));
				if (!names.has(parent)) continue;
				const depth = (depths.get(parent) ?? 0) + 1;
				depths.set(key(item.name), depth);
				parents.add(parent);
				return { item, depth, short: parts.slice(count).join("/"), branch: false };
			}
			depths.set(key(item.name), 0);
			return { item, depth: 0, short: item.name, branch: false };
		});
	for (const one of placed) one.branch = parents.has(key(one.item.name));
	return placed;
}

/**
 * The labels of a tree that are not under a folded one. A label's children follow it in the
 * tree, deeper than it, up to the next label as shallow as it is; a folded label hides them all
 * and stays itself, so it can be unfolded. What is folded under a folded label stays folded.
 */
export function unfolded<T>(tree: readonly Placed<T>[], folded: (item: T) => boolean): Placed<T>[] {
	const shown: Placed<T>[] = [];
	/** The depth of the folded label whose children are being passed over. */
	let hiding: number | null = null;
	for (const one of tree) {
		if (hiding !== null && one.depth > hiding) continue;
		hiding = one.branch && folded(one.item) ? one.depth : null;
		shown.push(one);
	}
	return shown;
}
