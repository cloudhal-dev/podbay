/**
 * D3: migrations are additive, numbered and literal SQL, for D1 and for the mailbox's Durable
 * Object. A migration that ran on an instance is part of that instance's history, so it is never
 * changed afterwards and never takes anything away.
 *
 * - D1: every file of `migrations/` is `NNNN_name.sql`, numbered from 0001 without a gap or a
 *   repeat;
 * - the mailbox: every entry of `mailboxMigrations` is named `N_name`, numbered from 1 without a
 *   gap or a repeat, and its SQL is written out: no `${…}` in the list;
 * - neither drops or renames a table, a column, an index, a view or a trigger;
 * - every migration is in `APPLIED` with a digest of its statements (comments and spacing taken
 *   out), so a migration that is changed after it was written fails, and a new one fails until
 *   its digest is added (the check prints the line). An entry is never changed or removed.
 *   The digest is of the statements in lower case, with `--` to the end of a line and `/* … *\/`
 *   taken out even inside a quoted literal: a change of case alone, or of text after `--` in a
 *   literal, is not seen.
 *
 * That the migrations build, from an empty database, what the code reads is proven by running
 * them: test/unit/migrations.test.ts in Node, and every Workers-runtime test, which starts from
 * an empty D1 and empty mailboxes. Migrating from the previous release waits for a release.
 *
 *   node scripts/checks/migrations.ts           check
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { type Check, read } from "./lib.ts";

export const D1_DIR = "migrations";
export const MAILBOX_FILE = "modules/mail/worker/durableObject/migrations.ts";

/**
 * Every migration that has been written, with the digest of its statements. Append only: a new
 * migration adds its line, as the check prints it; no line is ever changed or removed.
 */
export const APPLIED: Readonly<Record<string, string>> = {
	"d1/0001_auth": "697d5eadc6f419d1",
	"d1/0002_index": "153d8bb298b9465a",
	"d1/0003_invitations": "55ad755a3a0181d9",
	"d1/0004_api_keys": "0d8708e8d657a88d",
	"d1/0005_second_step": "9e4456893ea4be24",
	"d1/0006_recoveries": "ae3700344ef67bf3",
	"d1/0007_user_choices": "88baf7641886840c",
	"d1/0008_mail_send_log": "3e9066ba72c414cb",
	"d1/0009_public_limits": "b7f8c309ff5c472f",
	"d1/0010_manager_changes_seen": "49c05a34f8c8cd6b",
	"d1/0011_user_templates": "e0b4f03574c2ba34",
	"d1/0012_data_place": "48ea0ec376648f97",
	"d1/0013_second_step_grace": "6575c8d7f05d8bcf",
	"d1/0014_recovery_addresses": "40683d871b8a7bf8",
	"d1/0015_mailbox_addresses": "00454ef0dd7b5090",
	"mailbox/1_initial_setup": "5fe8aed8a3881798",
	"mailbox/2_add_email_threading": "8cc638214ea6e241",
	"mailbox/3_add_draft_folder": "6dbc7e86bfb5f8fa",
	"mailbox/4_add_message_id": "8686f471fc38099a",
	"mailbox/5_add_raw_headers": "f943a885ab25ee8a",
	"mailbox/6_mark_sent_emails_as_read": "d00b96284d1a57e5",
	"mailbox/7_add_cc_bcc": "006aaf7a2409b066",
	"mailbox/8_add_folder_date_indexes": "6cb9f977b04b4720",
	"mailbox/9_labels": "20eddec638a0815f",
	"mailbox/10_custom_folders_become_labels": "a061ef3941cfd665",
	"mailbox/11_message_id_index": "d488039d88d2d35a",
	"mailbox/12_draft_files": "d6d9e92ebd539096",
	"mailbox/13_deeds": "263bd5b0fdcf4117",
	"mailbox/14_originals": "4a3658fcba20180a",
	"mailbox/15_known_addresses": "c44069bd2fac8d42",
	"mailbox/16_states": "c7907d5f8b563bb6",
	"mailbox/17_submissions": "90a2c12039b79482",
	"mailbox/18_rules": "5f626abeb62510c4",
	"mailbox/19_drafts_read": "8238c6d87815d9f4",
	"mailbox/20_snooze_mute": "47641bbec0cac841",
	"mailbox/21_deeds_stepped": "c822bd4cc6b0b436",
	"mailbox/22_recipient_names": "bdaf78fae560f961",
	"mailbox/23_identity_and_keys": "8705a2407fd49b63",
	"mailbox/24_search": "ee09a3decc09c1b3",
	"mailbox/25_arrivals_ring": "38590980926c600d",
	"mailbox/26_submissions_sent_at": "117d701f484b7bd4",
	"mailbox/27_sender_name": "bff755f006ce9023",
	"mailbox/28_phishing_mark": "2c585447685e38ea",
	"mailbox/29_delivered_to": "226a946a0504ea14",
	"mailbox/30_exports": "336186663ab1942e",
};

export interface Migration {
	/** `d1/<file name without .sql>` or `mailbox/<name>`. */
	readonly id: string;
	readonly sql: string;
}

/** SQL without its comments, with every run of spaces as one, in lower case. */
export function statements(sql: string): string {
	return sql
		.replace(/\/\*[\s\S]*?\*\//g, " ")
		.replace(/--[^\n]*/g, " ")
		.replace(/\s+/g, " ")
		.replace(/ ?([(),;]) ?/g, "$1")
		.trim()
		.toLowerCase();
}

export function digest(sql: string): string {
	return createHash("sha256").update(statements(sql)).digest("hex").slice(0, 16);
}

const D1_NAME = /^(\d{4})_[a-z0-9_]+\.sql$/;
const MAILBOX_NAME = /^(\d+)_[a-z0-9_]+$/;
const TAKES_AWAY =
	/\bdrop\s+(?:table|column|index|view|trigger)\b|\brename\s+(?:to|column)\b|\balter\s+table\s+\S+\s+drop\b/;

/** The numbers must run 1, 2, 3… in the order the names are applied. */
function numbering(kind: string, names: string[], pattern: RegExp): string[] {
	const problems: string[] = [];
	for (const [i, name] of names.entries()) {
		const number = pattern.exec(name)?.[1];
		if (number === undefined) {
			problems.push(`${kind}: "${name}" is not a numbered name (rule D3)`);
		} else if (Number(number) !== i + 1) {
			problems.push(`${kind}: "${name}" is number ${Number(number)} in place ${i + 1} (rule D3)`);
		}
	}
	return problems;
}

/** The D1 migrations as files, in the order D1 applies them (by name). */
export function d1Problems(files: string[]): string[] {
	const sorted = [...files].sort();
	return numbering(D1_DIR, sorted, D1_NAME);
}

/** The mailbox's migrations as its source writes them: the list, in order. */
export function mailboxMigrations(source: string): {
	migrations: Migration[];
	problems: string[];
} {
	const start = source.indexOf("export const mailboxMigrations");
	if (start === -1) return { migrations: [], problems: [`${MAILBOX_FILE}: no mailboxMigrations`] };
	const end = source.indexOf("\n];", start);
	const list = source
		.slice(start, end === -1 ? undefined : end)
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/^\s*\/\/.*$/gm, "");
	const problems: string[] = [];
	if (/\$\{/.test(list)) {
		problems.push(`${MAILBOX_FILE}: a migration's SQL is built with \${…}; write it out (rule D3)`);
	}
	const migrations: Migration[] = [];
	const names = [...list.matchAll(/\bname:\s*"([^"]*)"/g)];
	for (const [i, match] of names.entries()) {
		const body = list.slice(match.index, names[i + 1]?.index ?? list.length);
		const sql = /\bsql:\s*(?:txn\()?\s*`([^`]*)`/.exec(body)?.[1];
		if (sql === undefined) {
			problems.push(`${MAILBOX_FILE}: "${match[1]}" has no SQL written as one literal (rule D3)`);
			continue;
		}
		migrations.push({ id: `mailbox/${match[1]}`, sql });
	}
	problems.push(
		...numbering(
			MAILBOX_FILE,
			migrations.map((m) => m.id.slice("mailbox/".length)),
			MAILBOX_NAME,
		),
	);
	return { migrations, problems };
}

/** Each migration takes nothing away and is the one that was written. */
export function historyProblems(
	migrations: Migration[],
	applied: Readonly<Record<string, string>>,
): string[] {
	const problems: string[] = [];
	const seen = new Set<string>();
	for (const { id, sql } of migrations) {
		seen.add(id);
		const takes = TAKES_AWAY.exec(statements(sql))?.[0];
		if (takes !== undefined) {
			problems.push(`${id}: "${takes}" takes something away; a migration only adds (rule D3)`);
		}
		const written = applied[id];
		const now = digest(sql);
		if (written === undefined) {
			problems.push(
				`${id} is new: add "${id}": "${now}", to APPLIED in scripts/checks/migrations.ts`,
			);
		} else if (written !== now) {
			problems.push(
				`${id} was changed after it was written; write a new migration instead (rule D3)`,
			);
		}
	}
	for (const id of Object.keys(applied)) {
		if (!seen.has(id)) problems.push(`${id} is in APPLIED and no longer exists (rule D3)`);
	}
	return problems;
}

/** Every migration of the repository, D1's and the mailbox's, with the problems of their form. */
export function allMigrations(): { migrations: Migration[]; problems: string[] } {
	const files = existsSync(D1_DIR) ? readdirSync(D1_DIR) : [];
	const problems = d1Problems(files);
	const d1 = files
		.filter((f) => D1_NAME.test(f))
		.sort()
		.map((f) => ({ id: `d1/${f.replace(/\.sql$/, "")}`, sql: read(`${D1_DIR}/${f}`) }));
	const mailbox = mailboxMigrations(read(MAILBOX_FILE));
	return {
		migrations: [...d1, ...mailbox.migrations],
		problems: [...problems, ...mailbox.problems],
	};
}

export const check: Check = {
	name: "migrations",
	run() {
		const { migrations, problems } = allMigrations();
		return [...problems, ...historyProblems(migrations, APPLIED)];
	},
};

if (import.meta.url === `file://${process.argv[1]}`) {
	const problems = await check.run();
	for (const p of problems) process.stderr.write(`migrations: ${p}\n`);
	process.exitCode = problems.length === 0 ? 0 : 1;
}
