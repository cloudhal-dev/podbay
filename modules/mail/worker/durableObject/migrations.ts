// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

export interface Migration {
	name: string;
	sql: string;
}

/**
 * Minimal migration runner that replaces workers-qb's DOQB.migrations().apply().
 *
 * Uses the `d1_migrations` tracking table for backward compatibility with
 * existing deployments that were managed by workers-qb. New deployments
 * create the same table so the schema is consistent either way.
 */
export function applyMigrations(
	sql: SqlStorage,
	migrations: Migration[],
	storage?: DurableObjectStorage,
): void {
	sql.exec(`CREATE TABLE IF NOT EXISTS d1_migrations (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL UNIQUE,
		applied_at TEXT NOT NULL DEFAULT (datetime('now'))
	)`);

	// One read says what is applied. The constructor runs at every wake of the object, also
	// from sleep with connections open (ADR-0013), so the check must stay this small.
	const applied = new Set([...sql.exec(`SELECT name FROM d1_migrations`)].map((row) => row.name));
	for (const migration of migrations) {
		if (applied.has(migration.name)) continue;

		// Strip any existing BEGIN/COMMIT wrapper from the migration SQL.
		// Cloudflare's DO runtime forbids SQL-level transactions -- must use
		// the JS storage.transactionSync() API instead.
		let migrationSql = migration.sql.trim();
		migrationSql = migrationSql.replace(/^\s*BEGIN\s+TRANSACTION\s*;?\s*/i, "");
		migrationSql = migrationSql.replace(/\s*COMMIT\s*;?\s*$/i, "");

		const escapedName = migration.name.replace(/'/g, "''");
		const run = () => {
			sql.exec(migrationSql);
			sql.exec(`INSERT INTO d1_migrations (name) VALUES ('${escapedName}')`);
		};

		if (storage) {
			// Preferred: atomic transaction via the DO JS API
			storage.transactionSync(run);
		} else {
			// Fallback: run without explicit transaction (each exec is auto-committed)
			run();
		}
	}
}

interface DurableObjectStorage {
	transactionSync: <T>(closure: () => T) => T;
}

/**
 * Wrap SQL in a transaction so multi-statement migrations are atomic.
 *
 * Without this, a migration like `1_initial_setup` (CREATE + INSERT +
 * CREATE + CREATE) could fail mid-way and leave the database in an
 * inconsistent state that the runner considers "applied" but is
 * actually broken.  SQLite transactions guarantee all-or-nothing.
 *
 * Single-statement migrations don't strictly need it but wrapping
 * uniformly costs nothing and avoids accidental omissions.
 */
function txn(sql: string): string {
	const trimmed = sql.trim();
	// Don't double-wrap if someone already added BEGIN/COMMIT
	if (/^\s*BEGIN\b/i.test(trimmed)) return trimmed;
	return `BEGIN TRANSACTION;\n${trimmed}\nCOMMIT;`;
}

export const mailboxMigrations: Migration[] = [
	{
		name: "1_initial_setup",
		sql: txn(`
            CREATE TABLE folders (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                is_deletable INTEGER NOT NULL DEFAULT 1
            );

            INSERT INTO folders (id, name, is_deletable) VALUES
                ('inbox', 'Inbox', 0),
                ('sent', 'Sent', 0),
                ('trash', 'Trash', 0),
                ('archive', 'Archive', 0),
                ('spam', 'Spam', 0);

            CREATE TABLE emails (
                id TEXT PRIMARY KEY,
                folder_id TEXT NOT NULL,
                subject TEXT,
                sender TEXT,
                recipient TEXT,
                date TEXT,
                read INTEGER DEFAULT 0,
                starred INTEGER DEFAULT 0,
                body TEXT,
                FOREIGN KEY(folder_id) REFERENCES folders(id) ON DELETE CASCADE
            );

            CREATE TABLE attachments (
                id TEXT PRIMARY KEY,
                email_id TEXT NOT NULL,
                filename TEXT NOT NULL,
                mimetype TEXT NOT NULL,
                size INTEGER NOT NULL,
                content_id TEXT,
                disposition TEXT,
                FOREIGN KEY(email_id) REFERENCES emails(id) ON DELETE CASCADE
            );
        `),
	},
	{
		name: "2_add_email_threading",
		sql: txn(`
            ALTER TABLE emails ADD COLUMN in_reply_to TEXT;
            ALTER TABLE emails ADD COLUMN email_references TEXT;
            ALTER TABLE emails ADD COLUMN thread_id TEXT;

            CREATE INDEX idx_emails_thread_id ON emails(thread_id);
            CREATE INDEX idx_emails_in_reply_to ON emails(in_reply_to);
        `),
	},
	{
		name: "3_add_draft_folder",
		sql: txn(`INSERT INTO folders (id, name, is_deletable) VALUES ('draft', 'Drafts', 0);`),
	},
	{
		name: "4_add_message_id",
		sql: txn(`ALTER TABLE emails ADD COLUMN message_id TEXT;`),
	},
	{
		name: "5_add_raw_headers",
		sql: txn(`ALTER TABLE emails ADD COLUMN raw_headers TEXT;`),
	},
	{
		name: "6_mark_sent_emails_as_read",
		sql: txn(`UPDATE emails SET read = 1 WHERE folder_id = 'sent' AND read = 0;`),
	},
	{
		name: "7_add_cc_bcc",
		sql: txn(`
            ALTER TABLE emails ADD COLUMN cc TEXT;
            ALTER TABLE emails ADD COLUMN bcc TEXT;
        `),
	},
	{
		// No txn() wrapper: Cloudflare's DO runtime requires state.storage.transactionSync()
		// instead of SQL-level BEGIN TRANSACTION. These are idempotent CREATE INDEX IF NOT EXISTS
		// statements so they're safe to run without a transaction.
		name: "8_add_folder_date_indexes",
		sql: `
            CREATE INDEX IF NOT EXISTS idx_emails_folder_id ON emails(folder_id);
            CREATE INDEX IF NOT EXISTS idx_emails_date ON emails(date);
            CREATE INDEX IF NOT EXISTS idx_emails_folder_date ON emails(folder_id, date DESC);
        `,
	},
	{
		// ADR-0007: a message carries any number of labels. The name is unique without regard to
		// ASCII case here; the code compares names in full before it writes one.
		name: "9_labels",
		sql: `
            CREATE TABLE labels (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                color INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            CREATE UNIQUE INDEX idx_labels_name ON labels(name COLLATE NOCASE);

            CREATE TABLE email_labels (
                email_id TEXT NOT NULL,
                label_id TEXT NOT NULL,
                PRIMARY KEY (email_id, label_id),
                FOREIGN KEY(email_id) REFERENCES emails(id) ON DELETE CASCADE,
                FOREIGN KEY(label_id) REFERENCES labels(id) ON DELETE CASCADE
            ) WITHOUT ROWID;
            CREATE INDEX idx_email_labels_label ON email_labels(label_id, email_id);
        `,
	},
	{
		// ADR-0007, decision 3: every folder a person made becomes a label, its messages keep the
		// label and go to Archive, and the folder is removed. The messages are moved before the
		// folder goes, so nothing can be deleted with it. Two folders whose names differ only in
		// case become one label.
		name: "10_custom_folders_become_labels",
		sql: `
            INSERT OR IGNORE INTO labels (id, name, color, created_at)
                SELECT 'lbl_' || lower(hex(randomblob(12))), name, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                FROM folders WHERE is_deletable = 1;

            INSERT OR IGNORE INTO email_labels (email_id, label_id)
                SELECT e.id, l.id
                FROM emails e
                JOIN folders f ON f.id = e.folder_id AND f.is_deletable = 1
                JOIN labels l ON l.name = f.name COLLATE NOCASE;

            UPDATE emails SET folder_id = 'archive'
                WHERE folder_id IN (SELECT id FROM folders WHERE is_deletable = 1);

            DELETE FROM folders WHERE is_deletable = 1;
        `,
	},
	{
		// An incoming message is matched to the messages it says it answers by their Message-ID.
		name: "11_message_id_index",
		sql: `CREATE INDEX IF NOT EXISTS idx_emails_message_id ON emails(message_id);`,
	},
	{
		// A draft keeps its files (ADR-0011): a file is declared, then its bytes arrive. Every
		// row that exists is a stored file, so nothing is rewritten. The index is the one the
		// table lacked: every read of a message asks for its files by the message.
		name: "12_draft_files",
		sql: `
			ALTER TABLE attachments ADD COLUMN uploading_since TEXT;
			CREATE INDEX IF NOT EXISTS idx_attachments_email ON attachments(email_id);
		`,
	},
	{
		// ADR-0014: one request acts on many conversations. A deed is what was asked (the change,
		// and for "everything" the filter, the count and the time of asking) and how far it is;
		// its changes are what each message had before: the place, a mark, a label gained or
		// lost. Neither table holds content, and both are emptied an hour after a deed.
		name: "13_deeds",
		sql: `
			CREATE TABLE deeds (
				id TEXT PRIMARY KEY,
				asked_at TEXT NOT NULL,
				unit TEXT NOT NULL,
				change TEXT NOT NULL,
				filter TEXT,
				conversations INTEGER NOT NULL DEFAULT 0,
				messages INTEGER NOT NULL DEFAULT 0,
				started_at TEXT,
				finished_at TEXT,
				position_date TEXT NOT NULL DEFAULT '',
				position_id TEXT NOT NULL DEFAULT '',
				undo_started_at TEXT
			);

			CREATE TABLE deed_changes (
				deed_id TEXT NOT NULL,
				email_id TEXT NOT NULL,
				kind TEXT NOT NULL,
				was TEXT NOT NULL,
				PRIMARY KEY (deed_id, email_id, kind, was)
			) WITHOUT ROWID;
			CREATE INDEX idx_deed_changes_email ON deed_changes(email_id);
		`,
	},
	{
		// ADR-0015: the original of a received message is kept. `raw_key` is the whole key of
		// the object that holds the bytes that arrived, and the only way to it; `raw_size` is
		// their number; `unparsed` says why a message has no parsed fields (`parser`,
		// `too_large` or `interrupted`); `auth_results` is the platform's own statement about
		// SPF, DKIM and DMARC. `arrivals` holds a message from the moment it is taken until its
		// row is written: the row is there before the bytes are, so the bucket never holds an
		// object no row names. Nothing is rewritten: every row that exists has no original.
		name: "14_originals",
		sql: `
			ALTER TABLE emails ADD COLUMN raw_key TEXT;
			ALTER TABLE emails ADD COLUMN raw_size INTEGER;
			ALTER TABLE emails ADD COLUMN unparsed TEXT;
			ALTER TABLE emails ADD COLUMN auth_results TEXT;

			CREATE TABLE arrivals (
				id TEXT PRIMARY KEY,
				raw_key TEXT NOT NULL,
				raw_size INTEGER NOT NULL,
				envelope_from TEXT NOT NULL DEFAULT '',
				started_at TEXT NOT NULL,
				attempts INTEGER NOT NULL DEFAULT 0
			);
		`,
	},
	{
		// ADR-0012: the addresses this mailbox has written to. A row is an address in lower case,
		// once; a name the outgoing message gave its recipient, if it gave one; how many messages
		// went to it; when it was last and first written to. Nothing of any message. `name_key`
		// is the name in lower case and only serves the comparison when an address is completed;
		// the index serves forgetting the least recently used. The table starts empty: mail
		// already in Sent is not read back.
		name: "15_known_addresses",
		sql: `
			CREATE TABLE known_addresses (
				id TEXT PRIMARY KEY,
				address TEXT NOT NULL UNIQUE,
				name TEXT,
				use_count INTEGER NOT NULL DEFAULT 0,
				last_used_at TEXT NOT NULL,
				created_at TEXT NOT NULL,
				name_key TEXT
			);
			CREATE INDEX idx_known_addresses_used ON known_addresses(last_used_at);
		`,
	},
	{
		// ADR-0013: what the mailbox tells the open app. One counter for each kind of change
		// (`shared/live.ts`), which only grows and is written with the change it counts. The
		// table holds four numbers and nothing of any message. They start at nought: mail that
		// is already here is not counted back.
		name: "16_states",
		sql: `
			CREATE TABLE states (
				kind TEXT PRIMARY KEY,
				value INTEGER NOT NULL DEFAULT 0
			) WITHOUT ROWID;
			INSERT INTO states (kind, value) VALUES
				('delivery', 0), ('mail', 0), ('labels', 0), ('settings', 0);
		`,
	},
	{
		// ADR-0016: outgoing mail waits before it leaves. The place Scheduled holds a message
		// from the press until it has left. `submissions` has one row for a message on its way:
		// its state (`waiting`, `sending`, `sent`, `failed`), the time it leaves, its next try,
		// who asked and when, why it failed, and the id the sending service gave it. `send_log`
		// has one row for each message that left, with its time and its kind and nothing of the
		// message: the caps are counted there, so deleting or moving sent mail frees no place.
		// It is filled from what is in Sent from the last day, so the caps do not start over.
		// Nothing is rewritten: mail already in Sent has no row in `submissions`.
		name: "17_submissions",
		sql: `
			INSERT INTO folders (id, name, is_deletable) VALUES ('scheduled', 'Scheduled', 0);

			CREATE TABLE submissions (
				email_id TEXT PRIMARY KEY,
				state TEXT NOT NULL,
				send_at TEXT NOT NULL,
				retry_at TEXT,
				attempts INTEGER NOT NULL DEFAULT 0,
				started_at TEXT,
				requested_at TEXT NOT NULL,
				requested_by TEXT NOT NULL,
				error TEXT,
				sent_at TEXT,
				service_id TEXT,
				FOREIGN KEY(email_id) REFERENCES emails(id) ON DELETE CASCADE
			);
			CREATE INDEX idx_submissions_state_send_at ON submissions(state, send_at);

			CREATE TABLE send_log (
				at TEXT NOT NULL,
				kind TEXT NOT NULL
			);

			INSERT INTO send_log (at, kind)
				SELECT date, 'person' FROM emails
				WHERE folder_id = 'sent' AND date >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day');
		`,
	},
	{
		// ADR-0008: a mailbox has rules for its incoming mail. `rules` has one row for each
		// rule: a blocked sender (`block`: an address or `@domain` in `sender`), a filter
		// (`filter`: its conditions and actions as JSON in `body`, its place in the order in
		// `position`), and the one automatic reply (`auto_reply`, with the id `auto_reply` and
		// the object in `body`). `set_by` and `set_at` say who made it and when: for the
		// automatic reply that person's right is asked again whenever a reply leaves.
		// `auto_reply_log` has one row for each address that was answered, with the time and
		// nothing of any message: a sender is answered once in seven days. Both tables start
		// empty: no mail that is already here is filed again, and nobody is answered for it.
		name: "18_rules",
		sql: `
			CREATE TABLE rules (
				id TEXT PRIMARY KEY,
				kind TEXT NOT NULL,
				position INTEGER NOT NULL DEFAULT 0,
				sender TEXT,
				body TEXT NOT NULL DEFAULT '{}',
				set_at TEXT NOT NULL,
				set_by TEXT NOT NULL DEFAULT ''
			);
			CREATE UNIQUE INDEX idx_rules_kind_sender ON rules(kind, sender);
			CREATE INDEX idx_rules_kind_position ON rules(kind, position);

			CREATE TABLE auto_reply_log (
				sender TEXT PRIMARY KEY,
				at TEXT NOT NULL
			) WITHOUT ROWID;
			CREATE INDEX idx_auto_reply_log_at ON auto_reply_log(at);
		`,
	},
	{
		// A draft is never unread (#123): the mailbox's own people wrote it. Drafts stored before
		// were written unread, and a message that came back from sending was made unread; both are
		// put right once. Nothing else is changed.
		name: "19_drafts_read",
		sql: `UPDATE emails SET read = 1 WHERE folder_id = 'draft' AND read = 0;`,
	},
	{
		// ADR-0010: a conversation can be snoozed, and a conversation can be muted. Snoozed is
		// a seventh place. A message in it has `snoozed_until`, the time it comes back, and
		// `snoozed_from`, the place it came from; once it is back, `snoozed_until` is the time it
		// came back, and `snoozed_from` is empty. `muted` is the mark of a muted conversation on
		// each of its messages. The index serves the mailbox's alarm, which looks for the
		// earliest time in Snoozed. Nothing is rewritten: no message is snoozed or muted.
		name: "20_snooze_mute",
		sql: `
			INSERT INTO folders (id, name, is_deletable) VALUES ('snoozed', 'Snoozed', 0);

			ALTER TABLE emails ADD COLUMN snoozed_until TEXT;
			ALTER TABLE emails ADD COLUMN snoozed_from TEXT;
			ALTER TABLE emails ADD COLUMN muted INTEGER NOT NULL DEFAULT 0;

			CREATE INDEX idx_emails_snoozed ON emails(folder_id, snoozed_until);
		`,
	},
	{
		// Issue #35: a deed whose page was left is finished by the mailbox's alarm. `stepped_at`
		// is when the page last took a step of the deed or of its undo; the alarm takes the deed
		// on once that is long enough ago. A deed of the release before has none, and counts from
		// the time it was started. Nothing is rewritten.
		name: "21_deeds_stepped",
		sql: `ALTER TABLE deeds ADD COLUMN stepped_at TEXT;`,
	},
	{
		// ADR-0024: a recipient's name travels beside the address. `recipient_names` is the map
		// from an address of To, Cc or Bcc, in lower case, to the name a person gave it, as JSON
		// text, written by a draft's save and the send routes and read when the message leaves.
		// It never decides where a message goes. Mail that arrives never has one. Nothing is
		// rewritten: no message has a name.
		name: "22_recipient_names",
		sql: `ALTER TABLE emails ADD COLUMN recipient_names TEXT;`,
	},
	{
		// ADR-0029: a mailbox's object keeps its own identity, and a file's key is written with
		// its row. `identity` has one row: the mailbox's id in the index and its address, written
		// by the Worker when the mailbox is made; an object made before learns its address from
		// its name when it next wakes, and its id from the Worker. The object reads the address it
		// sends as from here, never from its name. `storage_key` is the key of a file's bytes,
		// under the mailbox's id; `storage_key_next` is the key a file is being moved to while the
		// alarm moves it. A file stored before has neither, and its key is built from its row as
		// it was then until it is moved. Nothing is rewritten here.
		name: "23_identity_and_keys",
		sql: `
			CREATE TABLE identity (
				mailbox_id TEXT,
				address TEXT NOT NULL
			);
			ALTER TABLE attachments ADD COLUMN storage_key TEXT;
			ALTER TABLE attachments ADD COLUMN storage_key_next TEXT;
			CREATE INDEX idx_attachments_unmoved ON attachments(storage_key) WHERE storage_key IS NULL;
		`,
	},
	{
		// ADR-0031: a mailbox searches its mail through a full-text index in its own database.
		// `search` keeps the words of each message and not its text (contentless-delete), in four
		// columns, folded by Podbay before they are written (`shared/search-text.ts`); `search_rows`
		// gives each message the number the index needs. `search_forget` removes both whenever a
		// message's row is deleted, by any path. Only the tables are made here, so a wake stays as
		// small as before: mail that is already here is indexed by the mailbox's alarm.
		name: "24_search",
		sql: `
			CREATE VIRTUAL TABLE search USING fts5(
				subject, sender, recipients, text,
				content = '', contentless_delete = 1,
				tokenize = 'unicode61 remove_diacritics 2'
			);
			CREATE TABLE search_rows (
				n INTEGER PRIMARY KEY,
				email_id TEXT NOT NULL UNIQUE
			);
			CREATE TRIGGER search_forget AFTER DELETE ON emails BEGIN
				DELETE FROM search WHERE rowid IN (SELECT n FROM search_rows WHERE email_id = old.id);
				DELETE FROM search_rows WHERE email_id = old.id;
			END;
		`,
	},
	{
		// ADR-0030: inbound mail is filed from a queue, and the mailbox keeps the record of what
		// waits. `ring_at` is when the alarm sends an arrival's pointer to the queue again, unless
		// it is filed before; `claimed_at` is when a consumer last claimed it, so a second delivery
		// of the same pointer meanwhile does nothing; `auth_results` is the platform's statement,
		// which only the `email` handler is handed and the consumer files with the message. An
		// arrival left half done before this rings at once.
		name: "25_arrivals_ring",
		sql: `
			ALTER TABLE arrivals ADD COLUMN ring_at TEXT;
			ALTER TABLE arrivals ADD COLUMN claimed_at TEXT;
			ALTER TABLE arrivals ADD COLUMN auth_results TEXT;
			UPDATE arrivals SET ring_at = started_at;
			CREATE INDEX idx_arrivals_ring_at ON arrivals(ring_at);
		`,
	},
	{
		// ADR-0019, decision 2: a mailbox's figures count the mail it sent by the day it left.
		// The index serves that count, so it reads the last thirty days and not every message
		// ever sent. No data is added and nothing is rewritten.
		name: "26_submissions_sent_at",
		sql: `CREATE INDEX idx_submissions_state_sent_at ON submissions(state, sent_at);`,
	},
	{
		// ADR-0033: a received message keeps its sender's name, cleaned by `senderName`
		// (`shared/sender-names.ts`) and written once, when the message is filed, by nothing else.
		// A message that was sent, a draft and one the parser refused have none. Nothing is
		// rewritten: mail already stored is shown as before, with its address.
		name: "27_sender_name",
		sql: `ALTER TABLE emails ADD COLUMN sender_name TEXT;`,
	},
	{
		// ADR-0034: a message reported as phishing carries the mark on its row: when, and the id of
		// the person who reported it, which only the audit log reads. The mark follows the message
		// wherever it is moved and goes with its row. Nothing is rewritten: nothing is reported.
		name: "28_phishing_mark",
		sql: `
			ALTER TABLE emails ADD COLUMN phishing_reported_at TEXT;
			ALTER TABLE emails ADD COLUMN phishing_reported_by TEXT;
		`,
	},
	{
		// ADR-0036, decision 5: a message says which address it came to. `delivered_to` is the
		// envelope recipient as routing read it (lower case, without its tag): the mailbox's own
		// address or one of its aliases. The `email` handler writes it in the arrival's row, and
		// the consumer files it with the message; only mail that arrives has one. Mail from before
		// has none, and nothing is rewritten.
		name: "29_delivered_to",
		sql: `
			ALTER TABLE arrivals ADD COLUMN delivered_to TEXT;
			ALTER TABLE emails ADD COLUMN delivered_to TEXT;
		`,
	},
	{
		// ADR-0032: a mailbox is exported as one zip archive, made by the mailbox's alarm in steps.
		// `exports` has one row for each export: whose it is (`user_id`, the only person who
		// reaches it), its state (`running`, `ready`, `failed`, and `gone` for one that expired or
		// was deleted, kept a while so its person is told so), the key of its object, made under the
		// mailbox's id and read from here alone, the multipart upload it is written into, and where
		// the last step stopped: the phase, the message row, the rest of the entry being written,
		// the checksum and size of its data so far, the parts uploaded with their tags, and the
		// archive's length. `last_row` is the last message row when it started: a message stored
		// later is not in it. `tries` counts the steps begun since one last finished; `check_at` is
		// when its person's right is asked again. `export_entries` keeps a line for each entry, and
		// each message that was gone, until the central directory is written; `export_pieces` keeps
		// the part not full yet, in pieces. Both are emptied when the export is ready, fails or is
		// deleted. Nothing is rewritten.
		name: "30_exports",
		sql: `
			CREATE TABLE exports (
				id TEXT PRIMARY KEY,
				user_id TEXT NOT NULL,
				state TEXT NOT NULL,
				phase TEXT NOT NULL,
				started_at TEXT NOT NULL,
				expires_at TEXT,
				object_key TEXT,
				upload_id TEXT,
				last_row INTEGER NOT NULL,
				total INTEGER NOT NULL,
				done INTEGER NOT NULL DEFAULT 0,
				cursor_row INTEGER NOT NULL DEFAULT 0,
				entry_n INTEGER,
				plan TEXT,
				segment_offset INTEGER NOT NULL DEFAULT 0,
				crc INTEGER NOT NULL DEFAULT 0,
				entry_size INTEGER NOT NULL DEFAULT 0,
				stage TEXT,
				stage_after INTEGER NOT NULL DEFAULT 0,
				directory_at INTEGER,
				parts TEXT NOT NULL DEFAULT '[]',
				archive_size INTEGER NOT NULL DEFAULT 0,
				tries INTEGER NOT NULL DEFAULT 0,
				check_at TEXT
			);
			CREATE INDEX idx_exports_user ON exports(user_id);
			CREATE TABLE export_entries (
				export_id TEXT NOT NULL,
				n INTEGER NOT NULL,
				kind TEXT NOT NULL,
				name TEXT,
				email_id TEXT,
				crc INTEGER,
				size INTEGER,
				at INTEGER,
				place TEXT,
				labels TEXT,
				read INTEGER,
				starred INTEGER,
				date TEXT,
				source TEXT,
				original_missing INTEGER NOT NULL DEFAULT 0,
				PRIMARY KEY (export_id, n)
			);
			CREATE UNIQUE INDEX idx_export_entries_name ON export_entries(export_id, name) WHERE name IS NOT NULL;
			CREATE TABLE export_pieces (
				export_id TEXT NOT NULL,
				n INTEGER NOT NULL,
				bytes BLOB NOT NULL,
				PRIMARY KEY (export_id, n)
			);
		`,
	},
];

/**
 * The schema a mailbox has in this code: the name of its last migration. It is the code's, not
 * any one mailbox's: a mailbox's object applies the list when it next wakes, and nothing that
 * reads this wakes one.
 */
export const MAILBOX_SCHEMA: string = mailboxMigrations.at(-1)?.name ?? "";
