/**
 * The one seam the tests of a full mailbox reach the mailbox through (ADR-0040, decision 7). It
 * lives here, in the tests, and nothing of the product knows it: the mailbox object in memory is
 * given a state whose database
 *
 * - reports the size the test says (`size`), as if the object had read it;
 * - refuses every statement that is not a `SELECT` or a `DELETE` with the error the test says
 *   (`failWith`), the platform's full error by default, as the platform does over its limit
 *   (docs/cloudflare/ledger.json, `runtime.durable_objects.sqlite_full`); setting the alarm and
 *   `put` are refused with it too;
 * - keeps every statement it was sent and its cursor, so a test can say what a call wrote and
 *   how many rows (`rowsWritten`, ADR-0040, decision 9).
 *
 * Whether the local runtime enforces a limit at all is not known, and the seam does not rely on
 * it. It cannot make SQLite roll a transaction back as the platform's full error may: a test
 * of that holds the form of the call instead (only `SELECT` and `DELETE` were sent).
 */
import { runInDurableObject } from "cloudflare:test";
import { drizzle } from "drizzle-orm/durable-sqlite";
import * as schema from "../../modules/mail/worker/db/schema.ts";
import { forgetFull } from "../../modules/mail/worker/durableObject/room.ts";
import { objectAt } from "./helpers.ts";

/** The platform's full error, as its page shows it. */
export const PAGE_FULL_ERROR = "database or disk is full: SQLITE_FULL";

export interface Seam {
	/** The size the object reads, in bytes; `null` for its real size. */
	size: number | null;
	/** The error every statement but `SELECT` and `DELETE` throws; `null` for none. */
	failWith: string | null;
	/** Every statement sent since the seam was put in or last cleared. */
	statements: string[];
	cursors: SqlStorageCursor<Record<string, SqlStorageValue>>[];
}

const SEAM = "__podbayFullSeam" as const;

/** The mailbox object as the seam sees it: its state, its query builder and the seam. */
type Seamed = { [SEAM]?: Seam; ctx: DurableObjectState; db: unknown };

const bound = <T extends object>(target: T, name: string | symbol): unknown => {
	const value: unknown = Reflect.get(target, name, target);
	return typeof value === "function" ? value.bind(target) : value;
};

const passes = (query: string) => /^\s*(select|delete)\b/i.test(query);

function seamed(state: DurableObjectState, seam: Seam): DurableObjectState {
	const realStorage = state.storage;
	const realSql = realStorage.sql;
	const sql = new Proxy(realSql, {
		get(target, name) {
			if (name === "exec") {
				return (query: string, ...bindings: unknown[]) => {
					seam.statements.push(query);
					if (seam.failWith !== null && !passes(query)) throw new Error(seam.failWith);
					const cursor = target.exec(query, ...bindings);
					seam.cursors.push(cursor);
					return cursor;
				};
			}
			if (name === "databaseSize") return seam.size ?? target.databaseSize;
			return bound(target, name);
		},
	});
	const storage = new Proxy(realStorage, {
		get(target, name) {
			if (name === "sql") return sql;
			if ((name === "setAlarm" || name === "put") && seam.failWith !== null) {
				const message = seam.failWith;
				return () => Promise.reject(new Error(message));
			}
			return bound(target, name);
		},
	});
	return new Proxy(state, {
		get(target, name) {
			if (name === "storage") return storage;
			return bound(target, name);
		},
	});
}

/** The seam of a mailbox's object, put in the first time it is asked for. */
export async function seamOf(address: string, change: Partial<Seam> = {}): Promise<void> {
	await runInDurableObject(await objectAt(address), (instance) => {
		const object = instance as unknown as Seamed;
		let seam = object[SEAM];
		if (seam === undefined) {
			seam = { size: null, failWith: null, statements: [], cursors: [] };
			const ctx = seamed(object.ctx, seam);
			Object.defineProperty(object, "ctx", { value: ctx, configurable: true, writable: true });
			object.db = drizzle(ctx.storage, { schema });
			object[SEAM] = seam;
		}
		Object.assign(seam, change);
	});
}

/** The database is full: every write but a delete fails with the platform's error. */
export const fill = (address: string) => seamOf(address, { failWith: PAGE_FULL_ERROR });
/** The database takes writes again, and the object forgets the error it remembered. */
export async function makeRoom(address: string): Promise<void> {
	await seamOf(address, { failWith: null });
	await runInDurableObject(await objectAt(address), (instance) => {
		forgetFull((instance as unknown as Seamed).ctx);
	});
}

/** The size the object reads: `percent` of `limit`, in whole bytes. */
export const sizeAt = (address: string, percent: number, limit = 1_000_000_000) =>
	seamOf(address, { size: Math.floor((limit * percent) / 100) });

/** What the seam saw since it was last cleared: the statements, and the rows they wrote. */
export async function seen(address: string): Promise<{ statements: string[]; written: number }> {
	return runInDurableObject(await objectAt(address), (instance) => {
		const seam = (instance as unknown as Seamed)[SEAM];
		if (seam === undefined) return { statements: [], written: 0 };
		const written = seam.cursors.reduce((sum, cursor) => sum + cursor.rowsWritten, 0);
		return { statements: [...seam.statements], written };
	});
}

/** Forgets what the seam saw. */
export const clearSeen = (address: string) => seamOf(address, { statements: [], cursors: [] });
