import { describe, expect, it } from "vitest";
import { labelTree, unfolded } from "../../modules/mail/app/lib/label-tree.ts";

const tree = (...names: string[]) =>
	labelTree(names.map((name) => ({ name }))).map((placed) => [placed.depth, placed.short]);

describe("labels as a tree", () => {
	it("puts a label under the label its name starts with, children right after it", () => {
		expect(tree("Clients/Acme/Invoices", "Work", "Clients", "Clients/Acme", "Clients B")).toEqual([
			[0, "Clients"],
			[1, "Acme"],
			[2, "Invoices"],
			[0, "Clients B"],
			[0, "Work"],
		]);
	});

	it("keeps the whole name where the parent is not a label", () => {
		expect(tree("Projects/2026", "Archive")).toEqual([
			[0, "Archive"],
			[0, "Projects/2026"],
		]);
	});

	it("goes under the nearest label that exists, skipping a part that does not", () => {
		expect(tree("A", "A/B/C")).toEqual([
			[0, "A"],
			[1, "B/C"],
		]);
	});

	it("does not care about case when it looks for a parent", () => {
		expect(tree("clients", "Clients/Acme")).toEqual([
			[0, "clients"],
			[1, "Acme"],
		]);
	});

	it("calls a label a branch only when another label is under it", () => {
		const branches = labelTree(
			["Clients", "Clients/Acme", "Clients B", "Projects/2026", "Work"].map((name) => ({ name })),
		).map((placed) => [placed.item.name, placed.branch]);
		expect(branches).toEqual([
			["Clients", true],
			["Clients/Acme", false],
			["Clients B", false],
			["Projects/2026", false],
			["Work", false],
		]);
	});
});

describe("a folded branch of the tree", () => {
	const LABELS = [
		"Clients",
		"Clients/Acme",
		"Clients/Acme/Invoices",
		"Clients/Beta",
		"Clients B",
		"Work",
		"Work/Notes",
	].map((name) => ({ name }));
	const shown = (...folded: string[]) =>
		unfolded(labelTree(LABELS), (label) => folded.includes(label.name)).map(
			(placed) => placed.item.name,
		);

	it("shows every label while nothing is folded", () => {
		expect(shown()).toEqual(LABELS.map((label) => label.name));
	});

	it("hides every label under it, however deep, and stays in the rail itself", () => {
		expect(shown("Clients")).toEqual(["Clients", "Clients B", "Work", "Work/Notes"]);
	});

	it("hides nothing beside it or above it", () => {
		expect(shown("Clients/Acme")).toEqual([
			"Clients",
			"Clients/Acme",
			"Clients/Beta",
			"Clients B",
			"Work",
			"Work/Notes",
		]);
	});

	it("keeps a branch folded inside a folded one when the outer one is unfolded", () => {
		expect(shown("Clients", "Clients/Acme")).toEqual([
			"Clients",
			"Clients B",
			"Work",
			"Work/Notes",
		]);
		expect(shown("Clients/Acme")).not.toContain("Clients/Acme/Invoices");
	});
});
