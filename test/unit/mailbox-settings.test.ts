/**
 * Tier 0: the app's save of a mailbox's settings (#32). It makes one change on the copy it
 * holds; when the Worker refuses the save as made on an older copy, it reads the settings again
 * and makes the same change on top, so what another owner saved in the meantime stays.
 * The Worker's half (the compare, the 409) is proven in test/workerd/settings-save.test.ts.
 */
import { SETTINGS_STALE } from "@podbay/mail/shared";
import { describe, expect, it } from "vitest";
import {
	isStaleSave,
	SAVE_TRIES,
	type SettingsCopy,
	saveOnTop,
} from "../../modules/mail/app/lib/mailbox-settings.ts";
import type { MailboxSettings } from "../../modules/mail/app/types/index.ts";

const stale = () => ({ status: 409, body: { error: "changed", code: SETTINGS_STALE } });

/** A mailbox that takes a save only when it names the stored rev, as the Worker does. */
function mailbox(start: SettingsCopy & { rev: number }) {
	const state = { settings: { ...(start.settings ?? {}) }, rev: start.rev };
	const reads: number[] = [];
	const writes: { settings: MailboxSettings; rev: number }[] = [];
	return {
		state,
		reads,
		writes,
		read: async (): Promise<SettingsCopy> => {
			reads.push(state.rev);
			return { settings: { ...state.settings }, rev: state.rev };
		},
		write: async (settings: MailboxSettings, rev: number) => {
			writes.push({ settings, rev });
			if (rev !== state.rev) throw stale();
			state.settings = { ...settings };
			state.rev += 1;
			return { ...state };
		},
		/** Another owner saves in between. */
		elsewhere(change: Partial<MailboxSettings>) {
			state.settings = { ...state.settings, ...change };
			state.rev += 1;
		},
	};
}

describe("the app's save of a mailbox's settings", () => {
	it("saves its one change on the copy it holds, with that copy's rev", async () => {
		const box = mailbox({ settings: { fromName: "Team" }, rev: 4 });
		await saveOnTop({
			first: { settings: { fromName: "Team" }, rev: 4 },
			change: (settings) => ({ ...settings, agentSystemPrompt: "Be brief" }),
			read: box.read,
			write: box.write,
		});
		expect(box.reads).toEqual([]);
		expect(box.writes).toEqual([
			{ settings: { fromName: "Team", agentSystemPrompt: "Be brief" }, rev: 4 },
		]);
		expect(box.state).toEqual({
			settings: { fromName: "Team", agentSystemPrompt: "Be brief" },
			rev: 5,
		});
	});

	it("reads again when refused as stale and makes the one change on top of what it read", async () => {
		const box = mailbox({ settings: { fromName: "Team" }, rev: 4 });
		const copy = await box.read();
		// Another owner changes the signature after this copy was read.
		box.elsewhere({ signatures: [{ id: "0123456789abcdef", name: "", html: "Regards" }] });
		await saveOnTop({
			first: copy,
			change: (settings) => ({ ...settings, fromName: "Support" }),
			read: box.read,
			write: box.write,
		});
		expect(box.writes.map((w) => w.rev)).toEqual([4, 5]);
		// Both changes stay: the other owner's signature and this name.
		expect(box.state).toEqual({
			settings: {
				fromName: "Support",
				signatures: [{ id: "0123456789abcdef", name: "", html: "Regards" }],
			},
			rev: 6,
		});
	});

	it("never changes the copy it was given", async () => {
		const box = mailbox({ settings: { fromName: "Team" }, rev: 1 });
		const first = { settings: { fromName: "Team" }, rev: 1 };
		await saveOnTop({
			first,
			change: (settings) => {
				settings.fromName = "Changed in place";
				return settings;
			},
			read: box.read,
			write: box.write,
		});
		expect(first).toEqual({ settings: { fromName: "Team" }, rev: 1 });
	});

	it("reads first when the copy it holds has no rev", async () => {
		const box = mailbox({ settings: { fromName: "Team" }, rev: 7 });
		await saveOnTop({
			first: { settings: { fromName: "Old" } },
			change: (settings) => ({ ...settings, agentSystemPrompt: "x" }),
			read: box.read,
			write: box.write,
		});
		expect(box.reads).toEqual([7]);
		expect(box.writes).toEqual([
			{ settings: { fromName: "Team", agentSystemPrompt: "x" }, rev: 7 },
		]);
		await saveOnTop({
			first: undefined,
			change: (settings) => settings,
			read: box.read,
			write: box.write,
		});
		expect(box.reads).toEqual([7, 8]);
	});

	it("gives up after a few stale refusals and passes the last one on", async () => {
		let reads = 0;
		const refusal = saveOnTop({
			first: { settings: {}, rev: 1 },
			change: (settings) => settings,
			read: async () => ({ settings: {}, rev: 1 + ++reads }),
			write: async () => {
				throw stale();
			},
		});
		await expect(refusal).rejects.toEqual(stale());
		expect(reads).toBe(SAVE_TRIES - 1);
	});

	it("passes any other refusal on at once, without reading again", async () => {
		const box = mailbox({ settings: {}, rev: 1 });
		const notFresh = { status: 403, body: { code: "SESSION_NOT_FRESH" } };
		await expect(
			saveOnTop({
				first: { settings: {}, rev: 1 },
				change: (settings) => settings,
				read: box.read,
				write: async () => {
					throw notFresh;
				},
			}),
		).rejects.toBe(notFresh);
		expect(box.reads).toEqual([]);
	});

	it("knows the stale answer by its status and code only", () => {
		expect(isStaleSave(stale())).toBe(true);
		expect(isStaleSave({ status: 409, body: { code: "LABEL_EXISTS" } })).toBe(false);
		expect(isStaleSave({ status: 400, body: { code: SETTINGS_STALE } })).toBe(false);
		expect(isStaleSave(new Error("network"))).toBe(false);
		expect(isStaleSave(null)).toBe(false);
	});
});
