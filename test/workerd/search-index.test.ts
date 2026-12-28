// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3, ADR-0031: a mailbox searches its mail through a full-text index in its own database.
 *
 * Words are found by their start, folded the same on both sides (Turkish `İ I ı i` and the marks
 * of letters); what a person types is never the module's syntax; `from:`, `to:` and `subject:`
 * look in their own column; Spam and Trash stay out as before, in the list, the count, a deed and
 * the tools; mail that was there before is indexed by the alarm, two hundred a run, and found the
 * old way meanwhile; a message deleted for good, by any path, leaves nothing in the index; a draft
 * is found by what it says at its last save; only the first 200,000 characters of a text count;
 * the index is part of the mailbox's size; and a search reaches its own mailbox only.
 */
import {
	createExecutionContext,
	env,
	runDurableObjectAlarm,
	runInDurableObject,
	waitOnExecutionContext,
} from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { MAX_INDEXED_TEXT } from "../../modules/mail/shared/search-text.ts";
import { nextTime } from "../../modules/mail/worker/durableObject/alarm.ts";
import {
	INDEXED_AT_ONCE,
	indexSome,
} from "../../modules/mail/worker/durableObject/search-index.ts";
import { toolSearchEmails } from "../../modules/mail/worker/lib/tools.ts";
import {
	asked,
	Browser,
	createMailbox,
	inbound,
	json,
	migrate,
	mime,
	objectAt,
	seedMembership,
	seedUser,
	setupOwner,
} from "./helpers.ts";
import { receive } from "./queue-helpers.ts";

const A = "words@example.com";
const B = "other-words@example.com";
const path = (address: string) => `/api/v1/mailboxes/{${address}}`;
const M = path(A);

interface Line {
	id: string;
	subject: string;
	folder_id: string;
}
interface Answer {
	emails: Line[];
	totalCount: number;
	indexing?: number;
}

const owner = new Browser();
const reader = new Browser();
const outsider = new Browser();
const admin = new Browser();

/** Delivers a message to a mailbox, as the platform does, and files it. */
async function deliver(
	to: string,
	subject: string,
	body = "Hello",
	from = "ada@sender.test",
	headers: Record<string, string> = {},
): Promise<void> {
	const { message, rejections } = inbound(
		to,
		mime({ From: from, To: to, Subject: subject, ...headers }, body),
		{ from },
	);
	const ctx = createExecutionContext();
	await receive(message, env as never, ctx);
	await waitOnExecutionContext(ctx);
	expect(rejections).toEqual([]);
}

const search = async (params: Record<string, string>, who = owner, at = M) => {
	const res = await who.post(`${at}/search`, asked(`${new URLSearchParams(params)}`));
	expect(res.status, JSON.stringify(params)).toBe(200);
	return json<Answer>(res);
};
const subjects = async (params: Record<string, string>, who = owner, at = M) =>
	(await search(params, who, at)).emails.map((line) => line.subject).sort();

async function idOf(subject: string, address = A): Promise<string> {
	const found = await inMailbox(
		(sql) => [...sql.exec(`SELECT id FROM emails WHERE subject = ?1`, subject)],
		address,
	);
	expect(found, subject).toHaveLength(1);
	return String(found[0]?.id);
}
async function inMailbox<T>(
	run: (sql: SqlStorage, state: DurableObjectState) => T | Promise<T>,
	address = A,
): Promise<T> {
	return runInDurableObject(await objectAt(address), (_object, state) =>
		run(state.storage.sql, state),
	);
}
const move = async (subject: string, folderId: string) => {
	const moved = await owner.post(`${M}/emails/${await idOf(subject)}/move`, { folderId });
	expect(moved.status).toBe(200);
};
/**
 * The terms the index holds that begin with `start`, read through the module's vocabulary. The
 * vocabulary table is the test's: it is made in the mailbox's database when first asked for.
 */
const vocabulary = (start: string, address = A) =>
	inMailbox((sql) => terms(sql).filter((term) => term.startsWith(start)), address);
function terms(sql: SqlStorage): string[] {
	sql.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS test_words USING fts5vocab(search, 'row')`);
	return [...sql.exec(`SELECT term FROM test_words`)].map((row) => String(row.term));
}
const indexRows = (address = A) =>
	inMailbox(
		(sql) => Number([...sql.exec(`SELECT (SELECT COUNT(*) FROM search_rows) AS n`)][0]?.n ?? 0),
		address,
	);

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	expect((await owner.signIn("owner@example.com")).status).toBe(200);
	for (const address of [A, B]) {
		expect((await createMailbox(owner.cookie, address)).status).toBe(201);
	}
	const readerId = await seedUser("reader@example.com", "member");
	await seedMembership(A, readerId, "reader");
	await seedUser("outsider@example.com", "member");
	await seedUser("admin@example.com", "admin");
	for (const [browser, email] of [
		[reader, "reader@example.com"],
		[outsider, "outsider@example.com"],
		[admin, "admin@example.com"],
	] as const) {
		expect((await browser.signIn(email)).status).toBe(200);
	}

	await deliver(
		A,
		"Faturanız hazır",
		"<p>İSTANBUL şubesi, son ödeme tarihi yarın.</p>",
		"billing@shop.test",
	);
	await deliver(
		A,
		"Invoice 7",
		'Please say "hi" to the team. NEAR(a b) {subject}:x',
		"ada@sender.test",
	);
	await deliver(A, "Ilık bir gün", "Çiçekler açtı. reklam", "x@weather.test");
	await deliver(B, "Only in the other mailbox", "zebracrossing appears here only", "z@else.test");
});

describe("words, found by their start and folded the same on both sides (decisions 4, 6, 7)", () => {
	it("finds a word by its start, in any case, with or without Turkish letters", async () => {
		expect(await subjects({ query: "fatura" })).toEqual(["Faturanız hazır"]);
		expect(await subjects({ query: "faturaniz" })).toEqual(["Faturanız hazır"]);
		for (const query of ["istanbul", "İSTANBUL", "Istanbul", "ıstanbul"]) {
			expect(await subjects({ query }), query).toEqual(["Faturanız hazır"]);
		}
		for (const query of ["ilik", "ılık", "ILIK", "İlik"]) {
			expect(await subjects({ query }), query).toEqual(["Ilık bir gün"]);
		}
		expect(await subjects({ query: "sube odeme" })).toEqual(["Faturanız hazır"]);
		expect(await subjects({ query: "cicek" })).toEqual(["Ilık bir gün"]);
	});

	it("no longer finds a piece inside a word (Q1)", async () => {
		expect(await subjects({ query: "voice" })).toEqual([]);
		expect(await subjects({ query: "invoice" })).toEqual(["Invoice 7"]);
	});

	it("finds a phrase as it is, and leaves out what an excluded term holds", async () => {
		expect(await subjects({ query: '"son ödeme"' })).toEqual(["Faturanız hazır"]);
		expect(await subjects({ query: '"ödeme son"' })).toEqual([]);
		expect(await subjects({ query: "fatura -istanbul" })).toEqual([]);
		// Exclusions alone: everything outside Spam and Trash but what holds the word.
		expect(await subjects({ query: "-reklam" })).toEqual(["Faturanız hazır", "Invoice 7"]);
	});

	it("reads what a person types as words, never as the module's syntax", async () => {
		for (const query of [
			'"',
			'""',
			'a"b',
			"*",
			"^x",
			"NEAR(a b)",
			"subject:x",
			"{subject}:x",
			"AND",
			"OR",
			"NOT x",
			"-",
			Array.from({ length: 17 }, (_v, n) => `w${n}`).join(" "),
			"x".repeat(10_000),
			// A NUL and other control characters, which would end the module's string.
			"a\u0000b",
			"fat\u0000ura \u0007",
		]) {
			await search({ query: query.slice(0, 10_000) });
		}
		for (const operator of ["from", "to", "subject"]) {
			await search({ [operator]: "billing\u0000shop" });
		}
		// The control character is taken out, and what is left is looked for.
		expect(await subjects({ query: "fat\u0000ura" })).toEqual(["Faturanız hazır"]);
		// A term with a quote in it finds the message that holds it.
		expect(await subjects({ query: '"hi"' })).toEqual(["Invoice 7"]);
		expect(await subjects({ query: "NEAR(a b)" })).toEqual(["Invoice 7"]);
		// A search whose free text keeps no term finds nothing.
		expect((await search({ query: '" * -' })).totalCount).toBe(0);
	});
});

describe("from:, to: and subject: (decision 8)", () => {
	it("look in their own column, the value a phrase whose last word is a prefix", async () => {
		expect(await subjects({ from: "billing@shop" })).toEqual(["Faturanız hazır"]);
		expect(await subjects({ from: "shop.test" })).toEqual(["Faturanız hazır"]);
		expect(await subjects({ from: "istanbul" })).toEqual([]);
		expect(await subjects({ subject: "fatura" })).toEqual(["Faturanız hazır"]);
		expect(await subjects({ subject: "istanbul" })).toEqual([]);
		expect(await subjects({ to: "words@example" })).toHaveLength(3);
		expect(await subjects({ to: "billing" })).toEqual([]);
	});

	it("are no longer held to a pattern of 50 bytes", async () => {
		const long = "faturaniz hazir istanbul subesi son odeme tarihi yarin";
		expect(new TextEncoder().encode(long).byteLength).toBeGreaterThan(50);
		expect(await subjects({ query: long })).toEqual(["Faturanız hazır"]);
		expect(await subjects({ subject: "Faturanız hazır", from: "billing@shop.test" })).toEqual([
			"Faturanız hazır",
		]);
	});
});

describe("Spam and Trash, as before (decision 3)", () => {
	beforeAll(async () => {
		await deliver(A, "Hidden thrown away", "kumquat phrase here", "spam@hidden.test");
		await deliver(A, "Hidden unwanted", "kumquat phrase here", "spam@hidden.test");
		await move("Hidden thrown away", "trash");
		await move("Hidden unwanted", "spam");
	});

	it("are left out of a search that names no place, for words, phrases, exclusions and each operator", async () => {
		const asked: Record<string, string>[] = [
			{ query: "kumquat" },
			{ query: '"kumquat phrase"' },
			{ query: "-fatura -invoice -ilik" },
			{ from: "spam@hidden" },
			{ to: "words@example" },
			{ subject: "hidden" },
		];
		for (const params of asked) {
			const found = await search(params);
			expect(
				found.emails.filter((line) => line.subject.startsWith("Hidden")),
				JSON.stringify(params),
			).toEqual([]);
			expect(found.totalCount, JSON.stringify(params)).toBe(found.emails.length);
		}
	});

	it("are found when asked there", async () => {
		expect(await subjects({ query: "kumquat", folder: "trash" })).toEqual(["Hidden thrown away"]);
		expect(await subjects({ query: "kumquat", folder: "spam" })).toEqual(["Hidden unwanted"]);
	});

	it("are left out of a deed on everything a search finds, and of the tools", async () => {
		const asked = await owner.post(`${M}/bulk`, {
			filter: { query: "kumquat" },
			change: { read: true },
		});
		expect(asked.status).toBe(200);
		expect((await json<{ messages: number }>(asked)).messages).toBe(0);
		const tool = await toolSearchEmails(env as never, A, { query: "kumquat" });
		expect(tool).toEqual([]);
		const there = await toolSearchEmails(env as never, A, { query: "kumquat", folder: "trash" });
		expect(there.map((line) => line.subject)).toEqual(["Hidden thrown away"]);
	});
});

describe("mail that was there before the index (decisions 10 and 11)", () => {
	const OLD = "older@example.com";
	beforeAll(async () => {
		expect((await createMailbox(owner.cookie, OLD)).status).toBe(201);
		// Rows written straight into the database have no number, as mail stored before the index.
		await inMailbox((sql) => {
			const now = Date.now();
			for (let n = 0; n < INDEXED_AT_ONCE + 50; n++) {
				sql.exec(
					`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, body)
					 VALUES (?1, 'inbox', ?2, 'old@sender.test', ?3, ?4, ?5)`,
					`old-${n}`,
					`Old letter ${n}`,
					OLD,
					new Date(now - n * 60_000).toISOString(),
					n === INDEXED_AT_ONCE + 49 ? "<p>The oldest says Kayısı</p>" : "<p>plain</p>",
				);
			}
		}, OLD);
	});

	it("is found the old way while it waits, and the answer says how much waits", async () => {
		// The old way compares the text as it is written: it does not fold Turkish letters.
		const before = await search({ query: "Kayısı" }, owner, path(OLD));
		expect(before.emails.map((line) => line.subject)).toEqual([
			`Old letter ${INDEXED_AT_ONCE + 49}`,
		]);
		expect(before.indexing).toBe(INDEXED_AT_ONCE + 50);
		expect((await search({ query: "kayısı" }, owner, path(OLD))).totalCount).toBe(1);
		expect((await search({ query: "kayisi" }, owner, path(OLD))).totalCount).toBe(0);
	});

	it("is indexed two hundred messages a run, newest first, by the alarm's entry", async () => {
		await inMailbox((_sql, state) => indexSome({ ctx: state }), OLD);
		const after = await search({ query: "Kayısı" }, owner, path(OLD));
		expect(after.indexing).toBe(50);
		// The oldest is not reached yet, and is still found the old way.
		expect(after.totalCount).toBe(1);
		expect(
			await inMailbox(
				(sql) => [...sql.exec(`SELECT 1 FROM search_rows WHERE email_id = 'old-0'`)].length,
				OLD,
			),
		).toBe(1);
		await inMailbox((_sql, state) => indexSome({ ctx: state }), OLD);
		const done = await search({ query: "kayisi" }, owner, path(OLD));
		expect(done.indexing).toBe(0);
		expect(done.emails.map((line) => line.subject)).toEqual([`Old letter ${INDEXED_AT_ONCE + 49}`]);
	});

	it("is indexed by the alarm without telling the open app that mail changed", async () => {
		const counters = () =>
			inMailbox(
				(sql) =>
					Object.fromEntries(
						[...sql.exec(`SELECT kind, value FROM states ORDER BY kind`)].map((row) => [
							String(row.kind),
							Number(row.value),
						]),
					),
				OLD,
			);
		// Its numbers taken away again, as for mail from before the index.
		await inMailbox((sql) => {
			sql.exec(`DELETE FROM search WHERE rowid IN (SELECT n FROM search_rows)`);
			sql.exec(`DELETE FROM search_rows`);
		}, OLD);
		const before = await counters();
		await inMailbox(async (_sql, state) => {
			await state.storage.setAlarm(Date.now() + 3_600_000);
		}, OLD);
		expect(await runDurableObjectAlarm(await objectAt(OLD))).toBe(true);
		// The alarm sets itself again while mail waits, and runs by itself: wait until it is done.
		for (
			let run = 0;
			run < 20 && ((await search({ query: "x" }, owner, path(OLD))).indexing ?? 0) > 0;
			run++
		) {
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		expect((await search({ query: "x" }, owner, path(OLD))).indexing).toBe(0);
		expect(await counters()).toEqual(before);
	});

	it("sets no time for the index once nothing waits", async () => {
		await inMailbox(async (_sql, state) => {
			await state.storage.deleteAlarm();
			expect(nextTime(state.storage.sql, Date.now())).toBeNull();
		}, OLD);
	});
});

describe("what is written to the index, and when (decisions 2 and 5)", () => {
	it("indexes a draft at every save, by what it says now", async () => {
		const made = await owner.post(`${M}/drafts`, {
			subject: "Draft about apricots",
			body: "<p>first</p>",
		});
		expect(made.status).toBe(201);
		const { id } = await json<{ id: string }>(made);
		expect(await subjects({ query: "apricots", folder: "draft" })).toEqual([
			"Draft about apricots",
		]);
		const saved = await owner.fetch(`${M}/drafts/${id}`, {
			method: "PUT",
			body: JSON.stringify({ subject: "Draft about pears", body: "<p>second</p>" }),
		});
		expect(saved.status).toBe(200);
		expect(await subjects({ query: "apricots", folder: "draft" })).toEqual([]);
		expect(await subjects({ query: "pears", folder: "draft" })).toEqual(["Draft about pears"]);
		expect(await vocabulary("apricot")).toEqual([]);
	});

	it("binds only what it asks: free text with an operator that finds nothing answers nothing", async () => {
		const asked: Record<string, string>[] = [
			{ query: "fatura", subject: "!!" },
			{ query: "fatura -istanbul", from: "@" },
			{ query: "-fatura", to: "..." },
		];
		for (const params of asked) {
			const found = await search(params);
			expect(found.totalCount, JSON.stringify(params)).toBe(0);
			expect(found.emails, JSON.stringify(params)).toEqual([]);
		}
	});

	it("keeps a message whose subject folds into far more letters, and finds it by its sender", async () => {
		// One character that folding makes eighteen letters, many times over.
		const subject = "\uFDFA".repeat(500_000);
		await inMailbox((sql) =>
			sql.exec(
				`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, body)
				 VALUES ('expanding', 'inbox', ?1, 'expander@sender.test', ?2, ?3, 'plain words')`,
				subject,
				A,
				new Date().toISOString(),
			),
		);
		const written: string[] = [];
		const spy = vi.spyOn(console, "error").mockImplementation((...values: unknown[]) => {
			written.push(values.map(String).join(" "));
		});
		try {
			await inMailbox((_sql, state) => indexSome({ ctx: state }));
		} finally {
			spy.mockRestore();
		}
		// Its words were written, cut to their bound: nothing failed.
		expect(written.filter((line) => line.includes("search.index_failed"))).toEqual([]);
		expect((await search({ from: "expander@sender" })).emails.map((line) => line.id)).toEqual([
			"expanding",
		]);
		expect((await search({ query: "plain" })).emails.map((line) => line.id)).toContain("expanding");
		await inMailbox((sql) => sql.exec(`DELETE FROM emails WHERE id = 'expanding'`));
	});

	it("counts the first 200,000 characters of a text and nothing after them", async () => {
		const filler = "lorem ".repeat(Math.ceil(MAX_INDEXED_TEXT / 6));
		await deliver(A, "A long letter", `firstword ${filler} afterthecut`);
		expect(await subjects({ query: "firstword" })).toEqual(["A long letter"]);
		expect(await subjects({ query: "afterthecut" })).toEqual([]);
	});
});

describe("deleting for good leaves nothing in the index (decision 5; S13)", () => {
	it("removes a message's words when it is deleted for good, when Trash is emptied, and with the mailbox", async () => {
		await deliver(A, "Gone one", "uniqueonegrapefruit");
		await deliver(A, "Gone two", "uniquetwoplantain");
		expect(await vocabulary("uniqueone")).toEqual(["uniqueonegrapefruit"]);

		await move("Gone one", "trash");
		const id = await idOf("Gone one");
		expect((await owner.fetch(`${M}/emails/${id}`, { method: "DELETE" })).status).toBe(204);
		expect(await subjects({ query: "uniqueonegrapefruit", folder: "trash" })).toEqual([]);
		expect(await vocabulary("uniqueone")).toEqual([]);

		await move("Gone two", "trash");
		const emptied = await owner.post(`${M}/folders/trash/empty`, {});
		expect(emptied.status).toBe(200);
		expect(await vocabulary("uniquetwo")).toEqual([]);
		expect(
			await inMailbox((sql) => [
				...sql.exec(
					`SELECT n FROM search_rows r WHERE NOT EXISTS (SELECT 1 FROM emails e WHERE e.id = r.email_id)`,
				),
			]),
		).toEqual([]);
	});

	it("leaves no index of a mailbox that is deleted", async () => {
		const GONE = "gone-words@example.com";
		expect((await createMailbox(owner.cookie, GONE)).status).toBe(201);
		await deliver(GONE, "Kept for a moment", "vanishingword");
		expect(await vocabulary("vanishing", GONE)).toEqual(["vanishingword"]);
		const stub = await objectAt(GONE);
		// Deleting a mailbox needs fresh proof: a sign-in of a moment ago.
		const fresh = new Browser();
		expect((await fresh.signIn("owner@example.com")).status).toBe(200);
		expect((await fresh.fetch(path(GONE), { method: "DELETE" })).status).toBe(200);
		const left = await runInDurableObject(stub, (_object, state) => terms(state.storage.sql));
		expect(left).toEqual([]);
	});
});

describe("hostile mail is filed in bounded time and found by its first words (B1)", () => {
	it("a million one-letter words, and control and direction characters", async () => {
		const written: string[] = [];
		const keep = (...values: unknown[]) => {
			written.push(values.map(String).join(" "));
		};
		const spies = [
			vi.spyOn(console, "log").mockImplementation(keep),
			vi.spyOn(console, "warn").mockImplementation(keep),
			vi.spyOn(console, "error").mockImplementation(keep),
		];
		try {
			const started = performance.now();
			await deliver(A, "Many letters", `openingword ${"a ".repeat(1_000_000)}`);
			await deliver(A, "Odd characters", `‮directionword‬ \u0007bell ​zero`);
			expect(performance.now() - started).toBeLessThan(10_000);
		} finally {
			for (const spy of spies) spy.mockRestore();
		}
		expect(await subjects({ query: "openingword" })).toEqual(["Many letters"]);
		expect(await subjects({ query: "directionword" })).toEqual(["Odd characters"]);
		for (const line of written) {
			for (const mark of ["openingword", "directionword", "Many letters", "Odd characters"]) {
				expect(line).not.toContain(mark);
			}
		}
	});

	it("a message of nearly 25 MiB, its text too large for a row, is filed and found by its envelope sender", async () => {
		// Near the largest message the handler takes (25 MiB), its text too large for a row.
		const huge = "w ".repeat(12_000_000);
		await deliver(A, "Too large", huge, "huge@sender.test");
		const found = await search({ from: "huge@sender" });
		expect(found.totalCount).toBe(1);
		expect(await subjects({ query: "too" })).toEqual([]);
	});
});

describe("a search reaches its own mailbox only (B4)", () => {
	it("never finds a word only another mailbox holds", async () => {
		expect((await search({ query: "zebracrossing" })).totalCount).toBe(0);
		expect((await search({ query: "zebracrossing" }, owner, path(B))).totalCount).toBe(1);
	});

	it("lets a reader search, and tells someone without a membership nothing, whatever they manage", async () => {
		expect(await subjects({ query: "fatura" }, reader)).toEqual(["Faturanız hazır"]);
		for (const who of [outsider, admin]) {
			expect((await who.post(`${M}/search`, asked(`query=fatura`))).status).toBe(404);
		}
		const anonymous = new Browser();
		expect((await anonymous.post(`${M}/search`, asked(`query=fatura`))).status).toBe(401);
	});
});

describe("the index is part of the mailbox's size (decision 12)", () => {
	it("grows the database as messages are indexed, and is measured on a corpus", async (context) => {
		const SIZE = "measured@example.com";
		expect((await createMailbox(owner.cookie, SIZE)).status).toBe(201);
		const WORDS = [
			"invoice",
			"meeting",
			"fatura",
			"toplantı",
			"şirket",
			"çalışma",
			"proje",
			"teslim",
			"schedule",
			"budget",
			"rapor",
			"müşteri",
			"ödeme",
			"delivery",
			"contract",
			"sözleşme",
		];
		const COUNT = 1_000;
		let seed = 7;
		const next = () => {
			seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
			return seed;
		};
		const text = (words: number) =>
			Array.from({ length: words }, () => `${WORDS[next() % WORDS.length]}${next() % 500}`).join(
				" ",
			);
		let textBytes = 0;
		await inMailbox((sql) => {
			for (let n = 0; n < COUNT; n++) {
				const body = `<p>${text(300)}</p>`;
				textBytes += body.length;
				sql.exec(
					`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, body)
					 VALUES (?1, 'inbox', ?2, ?3, ?4, ?5, ?6)`,
					`m-${n}`,
					text(6),
					`sender${n % 40}@corpus.test`,
					SIZE,
					new Date(Date.now() - n * 1000).toISOString(),
					body,
				);
			}
		}, SIZE);
		const before = await inMailbox((_sql, state) => state.storage.sql.databaseSize, SIZE);
		while ((await search({ query: "x" }, owner, path(SIZE))).indexing ?? 0) {
			await inMailbox((_sql, state) => indexSome({ ctx: state }), SIZE);
		}
		const after = await inMailbox((_sql, state) => state.storage.sql.databaseSize, SIZE);
		expect(await indexRows(SIZE)).toBe(COUNT);
		expect(after).toBeGreaterThan(before);
		const index = after - before;
		// The index is smaller than the text it was made from.
		expect(index).toBeLessThan(textBytes);
		// The numbers are written in docs/status.md; the run's report shows them beside the test.
		await context.annotate?.(
			`corpus: ${COUNT} messages, ${textBytes} bytes of body; database ${before} bytes before indexing, ${after} after; index ${index} bytes (${Math.round((100 * index) / textBytes)}% of the body)`,
		);
	});
});
