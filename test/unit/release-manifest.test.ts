// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the release's manifest (ADR-0045, proposed; issue #21), what an installer reads before
 * it deploys a release. It names every binding of `wrangler.jsonc` and refuses a key it does not
 * class, so no binding is left out by accident; its migrations are the repository's own, and the
 * last of each is what the health answer reports; its version is the tag's and the health
 * answer's; it carries secret names and never a value; and the built tree that becomes the
 * archive holds no environment file and no local state.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mailboxMigrations } from "../../modules/mail/worker/durableObject/migrations.ts";
import { ledgerIds, parseJsonc } from "../../scripts/checks/ledger.ts";
import {
	buildManifest,
	distProblems,
	type Inputs,
	MANIFEST_VERSION,
	mailboxMigrationsOf,
	PLAN,
	secretsOf,
} from "../../scripts/release-manifest.ts";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const DIGEST = "a".repeat(64);

/** The repository's own inputs, with a release's tag, commit and archive made for the test. */
function repositoryInputs(overrides: Partial<Inputs> = {}): Inputs {
	const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
	return {
		tag: `v${pkg.version}`,
		commit: COMMIT,
		repository: "owner/name",
		packageVersion: pkg.version,
		archive: { file: `podbay-${pkg.version}.tar.gz`, sha256: DIGEST, bytes: 10 },
		wrangler: parseJsonc(readFileSync("wrangler.jsonc", "utf8")),
		d1Files: readdirSync("migrations"),
		mailboxSource: readFileSync("modules/mail/worker/durableObject/migrations.ts", "utf8"),
		secretsExample: readFileSync(".dev.vars.example", "utf8"),
		ledgerIds: ledgerIds(JSON.parse(readFileSync("docs/cloudflare/ledger.json", "utf8"))),
		...overrides,
	};
}

const wrangler = () =>
	parseJsonc(readFileSync("wrangler.jsonc", "utf8")) as Record<string, unknown>;

describe("the release manifest", () => {
	it("is built from this repository as it is", () => {
		const manifest = buildManifest(repositoryInputs());
		expect(manifest.manifestVersion).toBe(MANIFEST_VERSION);
		expect(manifest.commit).toBe(COMMIT);
		expect(manifest.build).toEqual({
			file: `podbay-${manifest.version}.tar.gz`,
			sha256: DIGEST,
			bytes: 10,
		});
		expect(manifest.worker.compatibilityDate).toBe(wrangler().compatibility_date);
		expect(manifest.plan).toEqual({ minimum: PLAN.minimum, facts: [...PLAN.facts] });
	});

	it("names every binding of wrangler.jsonc by its binding name and kind", () => {
		const config = wrangler() as {
			send_email: { name: string }[];
			d1_databases: { binding: string }[];
			r2_buckets: { binding: string }[];
			ai: { binding: string };
			durable_objects: { bindings: { name: string; class_name: string }[] };
			queues: { producers: { binding: string }[] };
		};
		const expected = [
			...config.send_email.map((one) => ({ name: one.name, type: "send_email" })),
			...config.d1_databases.map((one) => ({ name: one.binding, type: "d1" })),
			...config.r2_buckets.map((one) => ({ name: one.binding, type: "r2_bucket" })),
			{ name: config.ai.binding, type: "ai" },
			...config.durable_objects.bindings.map((one) => ({
				name: one.name,
				type: "durable_object",
				className: one.class_name,
			})),
			...config.queues.producers.map((one) => ({ name: one.binding, type: "queue" })),
		];
		const { bindings } = buildManifest(repositoryInputs());
		expect([...bindings].sort((a, b) => a.name.localeCompare(b.name))).toEqual(
			expected.sort((a, b) => a.name.localeCompare(b.name)),
		);
	});

	it("carries no name of a resource the deployer chooses", () => {
		const text = JSON.stringify(buildManifest(repositoryInputs()));
		const config = wrangler() as {
			d1_databases: { database_name: string; database_id: string }[];
			r2_buckets: { bucket_name: string }[];
		};
		expect(text).not.toContain("database_name");
		expect(text).not.toContain(config.d1_databases[0]?.database_id);
		expect(text).not.toContain("bucket_name");
	});

	it("says nothing of the project's own instance, an environment a release is not built with", () => {
		const text = JSON.stringify(buildManifest(repositoryInputs()));
		const config = wrangler() as { env?: Record<string, unknown> };
		expect(Object.keys(config.env ?? {})).toContain("cloudhal-dev");
		expect(text).not.toContain("cloudhal");
		expect(text).not.toContain("mail.cloudhal.dev");
	});

	it("lists the D1 migrations by file name, the last being what health reports", () => {
		const { migrations } = buildManifest(repositoryInputs());
		const files = readdirSync("migrations").sort();
		expect(migrations.d1).toEqual(files);
		expect(migrations.d1.at(-1)).toMatch(/^\d{4}_.+\.sql$/);
	});

	it("lists the mailbox's migrations as the code carries them", () => {
		const { migrations } = buildManifest(repositoryInputs());
		expect(migrations.mailbox).toEqual(mailboxMigrations.map((one) => one.name));
	});

	it("reads the mailbox's list and nothing before it", () => {
		const source = `const other = [\n\t{\n\t\tname: "0_elsewhere",\n\t},\n];\nexport const mailboxMigrations = [\n\t{\n\t\tname: "1_first",\n\t},\n\t{\n\t\tname: "2_second",\n\t},\n];\n`;
		expect(mailboxMigrationsOf(source)).toEqual(["1_first", "2_second"]);
		expect(() => mailboxMigrationsOf("export const mailboxMigrations = [];\n")).toThrow(/empty/);
		expect(() => mailboxMigrationsOf("const nothing = 1;\n")).toThrow();
	});

	it("names the secrets, required and optional, and never a value", () => {
		const example =
			"# A comment.\nAUTH_SECRET=value-that-must-not-travel\nSETUP_TOKEN=\n# POLICY_AUD=optional-value\n# Prose = not a name\n";
		expect(secretsOf(example)).toEqual([
			{ name: "AUTH_SECRET", required: true },
			{ name: "SETUP_TOKEN", required: true },
			{ name: "POLICY_AUD", required: false },
		]);
		const manifest = buildManifest(repositoryInputs({ secretsExample: example }));
		expect(JSON.stringify(manifest)).not.toContain("value-that-must-not-travel");
		expect(JSON.stringify(manifest)).not.toContain("optional-value");
	});

	it("names the variables with the defaults wrangler.jsonc gives them", () => {
		const vars = wrangler().vars as Record<string, unknown>;
		const { variables } = buildManifest(repositoryInputs());
		expect(variables).toEqual(
			Object.entries(vars).map(([name, value]) => ({ name, default: value })),
		);
	});

	it("lists queues, the inbound one today (ADR-0030), and a queue binding for each", () => {
		expect(buildManifest(repositoryInputs()).queues).toEqual({
			producers: ["INBOUND"],
			consumers: ["podbay-inbound"],
		});
		const withQueue = {
			...wrangler(),
			queues: {
				producers: [{ binding: "ARRIVALS", queue: "chosen" }],
				consumers: [{ queue: "chosen" }],
			},
		};
		const manifest = buildManifest(repositoryInputs({ wrangler: withQueue }));
		expect(manifest.queues).toEqual({ producers: ["ARRIVALS"], consumers: ["chosen"] });
		expect(manifest.bindings).toContainEqual({ name: "ARRIVALS", type: "queue" });
	});

	it.each([
		[
			"a key of wrangler.jsonc it does not class",
			{ wrangler: { ...wrangler(), kv_namespaces: [{ binding: "KV" }] } },
		],
		["a tag that is not v and a version", { tag: "release-1" }],
		["a tag that is not package.json's version", { tag: "v99.0.0" }],
		["a short commit id", { commit: "0123456" }],
		["a repository that is not owner/name", { repository: "name" }],
		["a digest that is not sha256", { archive: { file: "x.tar.gz", sha256: "abc", bytes: 1 } }],
		["a migration file of another name", { d1Files: ["0001_auth.sql", "notes.txt"] }],
		["no migration", { d1Files: [] }],
		["a plan fact the ledger does not hold", { ledgerIds: [] }],
		[
			"compatibility flags that are not names",
			{ wrangler: { ...wrangler(), compatibility_flags: [1] } },
		],
	] satisfies [string, Partial<Inputs>][])("refuses %s", (_what, overrides) => {
		expect(() => buildManifest(repositoryInputs(overrides))).toThrow();
	});

	it("takes a pre-release tag when package.json has that version", () => {
		const manifest = buildManifest(
			repositoryInputs({ tag: "v0.1.0-rc.1", packageVersion: "0.1.0-rc.1" }),
		);
		expect(manifest.version).toBe("0.1.0-rc.1");
	});
});

describe("the built tree that becomes the archive", () => {
	it("passes a tree of built files", () => {
		expect(
			distProblems([
				"client/index.html",
				"client/assets/app.js",
				"podbay/index.js",
				"podbay/wrangler.json",
			]),
		).toEqual([]);
	});

	it.each([
		"podbay/.dev.vars",
		"worker/.dev.vars",
		".dev.vars.production",
		"client/.env",
		".env.local",
		".wrangler/state/v3/d1/db.sqlite",
		"podbay/.e2e/secrets.json",
	])("refuses %s", (file) => {
		expect(distProblems(["client/index.html", file])).toHaveLength(1);
	});
});
