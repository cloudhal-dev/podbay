/**
 * The release's manifest (ADR-0045, proposed; issue #21): what an installer reads to know what a
 * release needs before it deploys it. Node only; the release workflow runs it, nothing shipped
 * imports it.
 *
 *   node scripts/release-manifest.ts check-dist <dir>
 *       the built tree holds no environment file and no local state; exit 1 with one line per
 *       file it refuses
 *   node scripts/release-manifest.ts write <archive> <out>
 *       writes the manifest of the archive to <out>
 *
 * `write` takes the tag, the commit and the repository from the environment GitHub sets for
 * every step (`GITHUB_REF_NAME`, `GITHUB_SHA`, `GITHUB_REPOSITORY`), so the workflow writes no
 * expression into the command. It reads `wrangler.jsonc`, `migrations/`, the mailbox's
 * migrations (`modules/mail/worker/durableObject/migrations.ts`, as text: the Worker's code is
 * never loaded here), `.dev.vars.example` (the names of the secrets, never a value), the root
 * `package.json` and the ledger. It refuses, and writes nothing, when:
 *
 * - the tag is not `v` and the version of `package.json`, which the health answer reports;
 * - the commit is not a full commit id, or the repository is not `owner/name`;
 * - `wrangler.jsonc` has a key this script does not class: a new kind of binding must be added
 *   here before a release can carry it, so no binding is left out of the manifest by accident;
 * - a migration file is not named `NNNN_name.sql`, or the mailbox's list reads empty;
 * - a ledger fact the manifest relies on (the minimum plan) is not in the ledger.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { ledgerIds, parseJsonc } from "./checks/ledger.ts";

/** The version of the manifest's form. An installer refuses a version it does not know. */
export const MANIFEST_VERSION = 1;

/**
 * The plan every promise of a release holds on, and the ledger facts that say so. Sending to any
 * recipient needs Workers Paid; what a release can do on Workers Free is not in the ledger in
 * full (D1 and R2 there are not recorded), so it is not promised (ADR-0045, question 4).
 */
export const PLAN = {
	minimum: "workers-paid",
	facts: ["plan.email_sending.workers_paid"],
} as const;

/** Keys of `wrangler.jsonc` that are not bindings, and what the manifest does with each. */
const SETTINGS = new Set([
	"$schema",
	"name",
	"main",
	"compatibility_date",
	"compatibility_flags",
	"observability",
	"assets",
	"vars",
	"migrations",
	// The project's own instance (docs/live-check.md), built only with CLOUDFLARE_ENV. A release is
	// built without it, so the manifest describes the top level and never an environment.
	"env",
]);
/** Keys of `wrangler.jsonc` that are bindings, read below. Any other key is refused. */
const BINDINGS = new Set([
	"send_email",
	"d1_databases",
	"r2_buckets",
	"ai",
	"durable_objects",
	"queues",
]);

const TAG = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const COMMIT = /^[0-9a-f]{40}$/;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const D1_FILE = /^\d{4}_[a-z0-9_]+\.sql$/;
/** An entry of the mailbox's list, as `migrations.ts` writes it: two tabs, then its name. */
const MAILBOX_ENTRY = /^\t\tname: "([0-9]+_[a-z0-9_]+)",$/gm;
/** What must never be in the archive: an environment file, the local runtime's state, a run's own files. */
const UNSHIPPABLE = /(^|\/)(\.dev\.vars|\.env)(\.[^/]*)?$|(^|\/)(\.wrangler|\.e2e)(\/|$)/;

export interface Binding {
	name: string;
	type: "send_email" | "d1" | "r2_bucket" | "ai" | "durable_object" | "queue";
	className?: string;
}

export interface Manifest {
	manifestVersion: number;
	product: "podbay";
	version: string;
	tag: string;
	repository: string;
	commit: string;
	build: { file: string; sha256: string; bytes: number };
	worker: {
		compatibilityDate: string;
		compatibilityFlags: string[];
		assets: Record<string, unknown>;
	};
	bindings: Binding[];
	durableObjectMigrations: { tag: string; [directive: string]: unknown }[];
	variables: { name: string; default: unknown }[];
	secrets: { name: string; required: boolean }[];
	migrations: { d1: string[]; mailbox: string[] };
	queues: { producers: string[]; consumers: string[] };
	plan: { minimum: string; facts: string[] };
}

/** What the manifest is built from: every input, already read. */
export interface Inputs {
	tag: string;
	commit: string;
	repository: string;
	packageVersion: string;
	archive: { file: string; sha256: string; bytes: number };
	wrangler: unknown;
	d1Files: string[];
	mailboxSource: string;
	secretsExample: string;
	ledgerIds: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const list = (value: unknown, where: string): Record<string, unknown>[] => {
	if (value === undefined) return [];
	if (!Array.isArray(value) || !value.every(isRecord)) throw new Error(`${where} is not a list`);
	return value;
};

const text = (value: unknown, where: string): string => {
	if (typeof value !== "string" || value === "") throw new Error(`${where} is not a name`);
	return value;
};

/** Every binding of the configuration, in the order the file gives them. */
export function bindingsOf(config: Record<string, unknown>): {
	bindings: Binding[];
	queues: Manifest["queues"];
} {
	const bindings: Binding[] = [];
	const queues: Manifest["queues"] = { producers: [], consumers: [] };
	for (const key of Object.keys(config)) {
		if (SETTINGS.has(key)) continue;
		if (!BINDINGS.has(key)) {
			throw new Error(`wrangler.jsonc: "${key}" is not classed by the release manifest`);
		}
		const value = config[key];
		if (key === "send_email") {
			for (const one of list(value, key)) {
				bindings.push({ name: text(one.name, `${key}.name`), type: "send_email" });
			}
		} else if (key === "d1_databases") {
			for (const one of list(value, key)) {
				bindings.push({ name: text(one.binding, `${key}.binding`), type: "d1" });
			}
		} else if (key === "r2_buckets") {
			for (const one of list(value, key)) {
				bindings.push({ name: text(one.binding, `${key}.binding`), type: "r2_bucket" });
			}
		} else if (key === "ai") {
			if (!isRecord(value)) throw new Error("ai is not an object");
			bindings.push({ name: text(value.binding, "ai.binding"), type: "ai" });
		} else if (key === "durable_objects") {
			if (!isRecord(value)) throw new Error("durable_objects is not an object");
			for (const one of list(value.bindings, "durable_objects.bindings")) {
				bindings.push({
					name: text(one.name, "durable_objects.bindings.name"),
					type: "durable_object",
					className: text(one.class_name, "durable_objects.bindings.class_name"),
				});
			}
		} else if (key === "queues") {
			if (!isRecord(value)) throw new Error("queues is not an object");
			for (const one of list(value.producers, "queues.producers")) {
				const name = text(one.binding, "queues.producers.binding");
				bindings.push({ name, type: "queue" });
				queues.producers.push(name);
			}
			for (const one of list(value.consumers, "queues.consumers")) {
				queues.consumers.push(text(one.queue, "queues.consumers.queue"));
			}
		}
	}
	return { bindings, queues };
}

/** The secrets `.dev.vars.example` names: a name set there is required, one in a comment optional. */
export function secretsOf(example: string): Manifest["secrets"] {
	const secrets: Manifest["secrets"] = [];
	for (const line of example.split("\n")) {
		const set = /^([A-Z][A-Z0-9_]*)=/.exec(line);
		const optional = /^#\s*([A-Z][A-Z0-9_]*)=/.exec(line);
		const name = set?.[1] ?? optional?.[1];
		if (name === undefined || secrets.some((one) => one.name === name)) continue;
		secrets.push({ name, required: set !== null });
	}
	return secrets;
}

/** The names of the mailbox's migrations, in order, read from the source of their list. */
export function mailboxMigrationsOf(source: string): string[] {
	const start = source.indexOf("export const mailboxMigrations");
	if (start === -1) throw new Error("the mailbox's migrations are not where they were");
	const names = [...source.slice(start).matchAll(MAILBOX_ENTRY)].map((match) => match[1] ?? "");
	if (names.length === 0) throw new Error("the mailbox's migrations read empty");
	return names;
}

/** The manifest of one release, or an error that says why there is none. */
export function buildManifest(inputs: Inputs): Manifest {
	const tag = TAG.exec(inputs.tag);
	if (tag === null) throw new Error(`the tag "${inputs.tag}" is not v and a version`);
	if (tag[1] !== inputs.packageVersion) {
		throw new Error(
			`the tag "${inputs.tag}" is not the version of package.json (${inputs.packageVersion}), which the health answer reports`,
		);
	}
	if (!COMMIT.test(inputs.commit)) throw new Error("the commit is not a full commit id");
	if (!REPOSITORY.test(inputs.repository)) throw new Error("the repository is not owner/name");
	if (!/^[0-9a-f]{64}$/.test(inputs.archive.sha256)) throw new Error("the digest is not sha256");

	const config = inputs.wrangler;
	if (!isRecord(config)) throw new Error("wrangler.jsonc is not an object");
	const { bindings, queues } = bindingsOf(config);

	const d1 = [...inputs.d1Files].sort();
	const wrong = d1.filter((file) => !D1_FILE.test(file));
	if (wrong.length > 0) throw new Error(`migrations/: not a migration: ${wrong.join(", ")}`);
	if (d1.length === 0) throw new Error("migrations/ holds no migration");

	const missing = PLAN.facts.filter((id) => !inputs.ledgerIds.includes(id));
	if (missing.length > 0) throw new Error(`not in the ledger: ${missing.join(", ")}`);

	const flags = config.compatibility_flags ?? [];
	if (!Array.isArray(flags) || !flags.every((flag) => typeof flag === "string")) {
		throw new Error("compatibility_flags is not a list of names");
	}
	const vars = config.vars ?? {};
	if (!isRecord(vars)) throw new Error("vars is not an object");
	const assets = config.assets ?? {};
	if (!isRecord(assets)) throw new Error("assets is not an object");

	return {
		manifestVersion: MANIFEST_VERSION,
		product: "podbay",
		version: inputs.packageVersion,
		tag: inputs.tag,
		repository: inputs.repository,
		commit: inputs.commit,
		build: { ...inputs.archive },
		worker: {
			compatibilityDate: text(config.compatibility_date, "compatibility_date"),
			compatibilityFlags: flags,
			assets,
		},
		bindings,
		durableObjectMigrations: list(config.migrations, "migrations").map((step) => ({
			...step,
			tag: text(step.tag, "migrations.tag"),
		})),
		variables: Object.entries(vars).map(([name, value]) => ({ name, default: value })),
		secrets: secretsOf(inputs.secretsExample),
		migrations: { d1, mailbox: mailboxMigrationsOf(inputs.mailboxSource) },
		queues,
		plan: { minimum: PLAN.minimum, facts: [...PLAN.facts] },
	};
}

/** Every file under a directory, relative to it, with `/` between the parts. */
function filesUnder(dir: string): string[] {
	return readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() || entry.isSymbolicLink())
		.map((entry) => relative(dir, join(entry.parentPath, entry.name)).split("\\").join("/"));
}

/** What in a built tree must not ship: one line for each such file. */
export function distProblems(files: readonly string[]): string[] {
	return files
		.filter((file) => UNSHIPPABLE.test(file))
		.map((file) => `${file}: must not be in a release (an environment file or local state)`);
}

/** The inputs as this repository holds them, with the archive read from disk. */
export function readInputs(archive: string, env: NodeJS.ProcessEnv): Inputs {
	const bytes = readFileSync(archive);
	const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version?: unknown };
	return {
		tag: env.GITHUB_REF_NAME ?? "",
		commit: env.GITHUB_SHA ?? "",
		repository: env.GITHUB_REPOSITORY ?? "",
		packageVersion: typeof pkg.version === "string" ? pkg.version : "",
		archive: {
			file: basename(archive),
			sha256: createHash("sha256").update(bytes).digest("hex"),
			bytes: statSync(archive).size,
		},
		wrangler: parseJsonc(readFileSync("wrangler.jsonc", "utf8")),
		d1Files: readdirSync("migrations").filter((file) => !file.startsWith(".")),
		mailboxSource: readFileSync("modules/mail/worker/durableObject/migrations.ts", "utf8"),
		secretsExample: readFileSync(".dev.vars.example", "utf8"),
		ledgerIds: ledgerIds(JSON.parse(readFileSync("docs/cloudflare/ledger.json", "utf8"))),
	};
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const [command, first, second] = process.argv.slice(2);
	try {
		if (command === "check-dist" && first !== undefined && second === undefined) {
			const problems = distProblems(filesUnder(first));
			for (const problem of problems) process.stderr.write(`${problem}\n`);
			process.exitCode = problems.length === 0 ? 0 : 1;
		} else if (command === "write" && first !== undefined && second !== undefined) {
			const manifest = buildManifest(readInputs(first, process.env));
			writeFileSync(second, `${JSON.stringify(manifest, null, 2)}\n`);
			process.stdout.write(`release-manifest: ${second} for ${manifest.tag}\n`);
		} else {
			process.stderr.write("usage: release-manifest.ts check-dist <dir> | write <archive> <out>\n");
			process.exitCode = 2;
		}
	} catch (error) {
		process.stderr.write(
			`release-manifest: ${error instanceof Error ? error.message : String(error)}\n`,
		);
		process.exitCode = 1;
	}
}
