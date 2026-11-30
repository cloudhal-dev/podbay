// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the record of the rulesets that guard release tags (S16; issue #21). Only the project
 * lead may create a tag `v*`, the pattern the release workflow starts on; and no tag can be moved
 * or deleted, by anyone. These files are the record of what GitHub holds, compared by hand
 * (docs/repository.md); this test holds the record to its rule, so a change to it is seen.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface Ruleset {
	name: string;
	target: string;
	enforcement: string;
	conditions: { ref_name: { include: string[]; exclude: string[] } };
	bypass_actors: { actor_id: number | null; actor_type: string; bypass_mode: string }[];
	rules: { type: string }[];
}

const ruleset = (name: string) =>
	JSON.parse(readFileSync(`.github/rulesets/${name}.json`, "utf8")) as Ruleset;

/** The tag patterns the release workflow starts on, one to a line under `tags:`. */
function releaseTags(): string[] {
	const text = readFileSync(".github/workflows/release.yml", "utf8");
	const block = /^ {4}tags:\n((?: {6}- .*\n)+)/m.exec(text);
	return [...(block?.[1] ?? "").matchAll(/- "([^"]+)"/g)].map((match) => match[1] ?? "");
}

describe("the rulesets of release tags", () => {
	it("let only the project lead create a tag v*", () => {
		const creation = ruleset("release-tag-creation");
		expect(creation.target).toBe("tag");
		expect(creation.enforcement).toBe("active");
		expect(creation.conditions.ref_name).toEqual({ include: ["refs/tags/v*"], exclude: [] });
		expect(creation.rules).toEqual([{ type: "creation" }]);
		expect(creation.bypass_actors).toEqual([
			{ actor_id: 8898640, actor_type: "User", bypass_mode: "always" },
		]);
	});

	it("cover every tag the release workflow starts on", () => {
		const tags = releaseTags();
		expect(tags.length).toBeGreaterThan(0);
		const covered = ruleset("release-tag-creation").conditions.ref_name.include;
		for (const tag of tags) expect(covered).toContain(`refs/tags/${tag}`);
	});

	it("let nobody move or delete a tag", () => {
		const tags = ruleset("release-tags");
		expect(tags.enforcement).toBe("active");
		expect(tags.conditions.ref_name.include).toEqual(["~ALL"]);
		expect(tags.bypass_actors).toEqual([]);
		expect(tags.rules.map((rule) => rule.type).sort()).toEqual([
			"deletion",
			"non_fast_forward",
			"update",
		]);
	});
});
