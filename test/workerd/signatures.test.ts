/**
 * Tier 3: a mailbox's signatures (ADR-0022, rule S1 and D2), through the route that saves its
 * settings.
 *
 * - a new mailbox has none, in the new form; an owner saves several, and the Worker makes their ids;
 * - a save with eleven signatures, a body over 4,000 characters, a name over 60, an unknown field
 *   or key, an id the Worker did not make, or a default that names no signature is refused with
 *   400 and changes nothing, nor is it recorded;
 * - a save on an older copy is refused with 409 and changes nothing;
 * - a sender and a reader get 403, and someone without a membership 404, and nothing changes;
 * - a stored `signature`, the one an older mailbox has, is read in the new form, and the next
 *   save, whatever it changes, writes the new form and drops it;
 * - the settings hold ten full signatures beside the rest, and no more than 64 KiB.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { json, testEnv } from "./helpers.ts";
import { as, DESK, M, people } from "./rules-helpers.ts";

/** A signature as a save may send it: what is not allowed in it too, for the refused cases. */
interface Signature {
	id?: string;
	name: string;
	html: string;
	[field: string]: unknown;
}
interface Copy {
	settings: Record<string, unknown> & {
		signatures?: Signature[];
		signatureFor?: { new: string | null; answer: string | null; [key: string]: unknown };
	};
	rev: number;
}

/** What is stored, read from the index rather than through a route. */
async function stored(): Promise<Copy> {
	const row = await testEnv.DB.prepare(
		`select "settings", "rev" from "mailboxes" where "address" = ?1`,
	)
		.bind(DESK)
		.first<{ settings: string; rev: number }>();
	return { settings: JSON.parse(row?.settings ?? "{}"), rev: row?.rev ?? 0 };
}

async function recorded(): Promise<number> {
	const row = await testEnv.DB.prepare(
		`select count(*) as "n" from "audit" where "action" = 'mailbox.settings_updated' and "target" = ?1`,
	)
		.bind(DESK)
		.first<{ n: number }>();
	return row?.n ?? 0;
}

/** Writes the settings straight into the index, as an older Podbay left them. */
async function storeRaw(settings: Record<string, unknown>): Promise<void> {
	await testEnv.DB.prepare(`update "mailboxes" set "settings" = ?1 where "address" = ?2`)
		.bind(JSON.stringify(settings), DESK)
		.run();
}

const read = async (who = "owner") => json<Copy>(await as(who).fetch(M));
const save = (who: string, settings: unknown, rev: number) =>
	as(who).fetch(M, { method: "PUT", body: JSON.stringify({ settings, rev }) });

/** Saves on the stored copy, with `change` made to it, as the owner. */
async function change(make: (settings: Copy["settings"]) => Copy["settings"]) {
	const copy = await read();
	return save("owner", make(copy.settings), copy.rev);
}

beforeAll(() => people([]));

describe("a mailbox's signatures", () => {
	it("a new mailbox has none, in the new form", async () => {
		const { settings } = await read();
		expect(settings.signatures).toEqual([]);
		expect(settings.signatureFor).toEqual({ new: null, answer: null });
		expect("signature" in settings).toBe(false);
		expect("signature" in (await stored()).settings).toBe(false);
	});

	it("an owner saves several, with a default for each kind, and the Worker makes their ids", async () => {
		const res = await change((settings) => ({
			...settings,
			signatures: [
				{ name: "Short", html: "<p>Ayşe</p>" },
				{ name: "", html: "<p>Ayşe, Support</p>" },
			],
			signatureFor: { new: null, answer: null },
		}));
		expect(res.status).toBe(200);
		const saved = (await json<Copy>(res)).settings;
		const [short, long] = saved.signatures ?? [];
		expect(short?.id).toMatch(/^[0-9a-f]{16}$/);
		expect(long?.id).toMatch(/^[0-9a-f]{16}$/);
		expect(short?.id).not.toBe(long?.id);
		expect(saved.signatures?.map((one) => one.name)).toEqual(["Short", ""]);
		expect((await stored()).settings.signatures).toEqual(saved.signatures);

		const chosen = await change((settings) => ({
			...settings,
			signatureFor: { new: short?.id ?? null, answer: long?.id ?? null },
		}));
		expect(chosen.status).toBe(200);
		expect((await read()).settings.signatureFor).toEqual({ new: short?.id, answer: long?.id });
	});
});

describe("a save that is not what a save may carry is refused whole", () => {
	const many = (count: number) =>
		Array.from({ length: count }, (_, i) => ({ name: `Sig ${i}`, html: "<p>x</p>" }));
	const cases: [string, (settings: Copy["settings"]) => Copy["settings"]][] = [
		["eleven signatures", (s) => ({ ...s, signatures: many(11) })],
		[
			"a body over 4,000 characters",
			(s) => ({ ...s, signatures: [{ name: "Long", html: "x".repeat(4001) }] }),
		],
		[
			"a name over 60 characters",
			(s) => ({ ...s, signatures: [{ name: "n".repeat(61), html: "x" }] }),
		],
		[
			"an unknown field",
			(s) => ({ ...s, signatures: [{ name: "a", html: "b", style: "color: red" }] }),
		],
		[
			"an unknown key of the defaults",
			(s) => ({ ...s, signatureFor: { new: null, answer: null, forward: null } }),
		],
		[
			"an id the Worker did not make",
			(s) => ({ ...s, signatures: [{ id: "cccccccccccccccc", name: "a", html: "b" }] }),
		],
		[
			"a default that names no signature",
			(s) => ({ ...s, signatureFor: { new: "dddddddddddddddd", answer: null } }),
		],
		["defaults without a list", ({ signatures: _list, ...s }) => s],
	];

	for (const [what, make] of cases) {
		it(`${what}: 400, and nothing changes`, async () => {
			const before = await stored();
			const count = await recorded();
			const res = await change(make);
			expect(res.status).toBe(400);
			expect(await json(res)).toEqual({ error: "Invalid request", code: "INVALID" });
			expect(await stored()).toEqual(before);
			expect(await recorded()).toBe(count);
		});
	}

	it("a save on an older copy: 409, and nothing changes", async () => {
		const copy = await read();
		expect((await save("owner", copy.settings, copy.rev)).status).toBe(200);
		const before = await stored();
		const res = await save(
			"owner",
			{ ...copy.settings, signatures: [{ name: "Stale", html: "<p>Stale</p>" }] },
			copy.rev,
		);
		expect(res.status).toBe(409);
		expect((await json<{ code: string }>(res)).code).toBe("STALE");
		expect(await stored()).toEqual(before);
	});
});

describe("who may change the signatures", () => {
	for (const [who, status] of [
		["sender", 403],
		["reader", 403],
		["outsider", 404],
	] as const) {
		it(`a ${who} gets ${status}, and nothing changes`, async () => {
			const before = await stored();
			const copy = await read();
			const res = await save(
				who,
				{ ...copy.settings, signatures: [{ name: "Mine", html: "<p>Mine</p>" }] },
				copy.rev,
			);
			expect(res.status).toBe(status);
			expect(await stored()).toEqual(before);
		});
	}

	it("a sender and a reader read the signatures, to choose among them while writing", async () => {
		const owner = (await read()).settings.signatures;
		expect(owner?.length).toBeGreaterThan(0);
		expect((await read("sender")).settings.signatures).toEqual(owner);
		expect((await read("reader")).settings.signatures).toEqual(owner);
	});
});

describe("the one signature an older mailbox stored", () => {
	it("is read in the new form, chosen for both kinds when it was on", async () => {
		const { fromName } = (await stored()).settings;
		await storeRaw({ fromName, signature: { enabled: true, text: "Regards <team>" } });
		const { settings } = await read();
		expect(settings.signatures).toEqual([
			{ id: "0000000000000000", name: "", html: "Regards &lt;team&gt;" },
		]);
		expect(settings.signatureFor).toEqual({ new: "0000000000000000", answer: "0000000000000000" });
		expect("signature" in settings).toBe(false);
	});

	it("is chosen for neither when it was off", async () => {
		await storeRaw({ signature: { enabled: false, text: "", html: "<p>Off</p>" } });
		const { settings } = await read();
		expect(settings.signatures).toEqual([{ id: "0000000000000000", name: "", html: "<p>Off</p>" }]);
		expect(settings.signatureFor).toEqual({ new: null, answer: null });
	});

	it("is written in the new form at the next save, whatever it changes, and the old key goes", async () => {
		await storeRaw({
			fromName: "Desk",
			signature: { enabled: true, html: "<p>Old</p>", text: "Old" },
		});
		const res = await change((settings) => ({ ...settings, fromName: "Desk again" }));
		expect(res.status).toBe(200);
		const kept = (await stored()).settings;
		expect("signature" in kept).toBe(false);
		expect(kept.signatures).toEqual([{ id: "0000000000000000", name: "", html: "<p>Old</p>" }]);
		expect(kept.signatureFor).toEqual({ new: "0000000000000000", answer: "0000000000000000" });
		expect(kept.fromName).toBe("Desk again");
	});

	it("a save that still carries the old key alone is read as the old form is, and stored new", async () => {
		const copy = await read();
		const { signatures: _s, signatureFor: _f, ...rest } = copy.settings;
		const res = await save(
			"owner",
			{ ...rest, signature: { enabled: false, text: "Plain" } },
			copy.rev,
		);
		expect(res.status).toBe(200);
		const kept = (await stored()).settings;
		expect("signature" in kept).toBe(false);
		expect(kept.signatures).toEqual([{ id: "0000000000000000", name: "", html: "Plain" }]);
		expect(kept.signatureFor).toEqual({ new: null, answer: null });
	});
});

describe("how much the settings hold", () => {
	it("ten full signatures fit beside the other settings", async () => {
		const res = await change((settings) => ({
			...settings,
			signatures: Array.from({ length: 10 }, (_, i) => ({
				name: "n".repeat(60),
				html: `${i}`.repeat(4000),
			})),
			signatureFor: { new: null, answer: null },
		}));
		expect(res.status).toBe(200);
		expect((await stored()).settings.signatures).toHaveLength(10);
	});

	it("settings over 64 KiB are refused, and nothing changes", async () => {
		const before = await stored();
		const res = await change((settings) => ({ ...settings, note: "x".repeat(64 * 1024) }));
		expect(res.status).toBe(400);
		expect((await json<{ code: string }>(res)).code).toBe("TOO_LARGE");
		expect(await stored()).toEqual(before);
	});
});
