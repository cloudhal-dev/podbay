// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/** The mailbox registry: list, create, read, change settings, delete. The index is D1. */
import { errorFields, log } from "@podbay/platform/log";
import { Hono } from "hono";
import { z } from "zod";
import { NOT_FRESH } from "../../../../workers/auth/fresh";
import type { ApiContext } from "../../../../workers/auth/middleware";
import {
	createMailbox,
	deleteMailbox,
	type MailboxRow,
	mailboxesOf,
	updateMailboxSettings,
} from "../../../../workers/auth/store";
import { configuredDomains } from "../../shared/addresses";
import { DELETE_UNFINISHED_CODE, type DeletionReport } from "../../shared/exports";
import { mailboxAddressFor } from "../../shared/inbound";
import { SETTINGS_STALE } from "../../shared/mailbox-settings";
import { signaturesOf, withSignatures } from "../../shared/signatures";
import { parseSignatures } from "../../shared/signatures-schema";
import { addressesOf, addressesOfMany } from "../lib/addresses";
import { mailboxStub } from "../lib/mailbox-rpc";
import { deleteObjects, deleteUnder, listedUnder } from "../lib/messages";
import { noticeAddress } from "../lib/notice-sender";
import { settingsSaved } from "./live";

const CreateBody = z.object({
	email: z.string().max(254),
	name: z.string().trim().min(1).max(120),
	settings: z.record(z.string(), z.unknown()).optional(),
	/** Who gets the mailbox. Defaults to the creator. */
	ownerUserId: z.string().min(1).max(128).optional(),
});
const SettingsBody = z.object({
	settings: z.record(z.string(), z.unknown()),
	/** The `rev` of the copy the change was made on. Without it a save is refused (#32). */
	rev: z.number().int().positive(),
});

/** A save made on an older copy of the settings than the stored one: nothing was changed. */
const STALE = {
	error: "The settings were changed in the meantime. Read them again and save on top.",
	code: SETTINGS_STALE,
};

/** Room for ten full signatures beside the other settings (ADR-0022, decision 4). */
const MAX_SETTINGS_BYTES = 64 * 1024;

/** A save whose signatures are not what a save may carry (ADR-0022, decision 5). */
const INVALID = { error: "Invalid request", code: "INVALID" };

/**
 * The shape the app has always used: the address is the public id of a mailbox. Its signatures
 * are shown in the new form, whichever form is stored (ADR-0022, decision 6). `addresses` is
 * every address of the mailbox, its own first: its members choose among them when they write
 * (ADR-0036, decision 7). The path keeps naming the mailbox by its own address (decision 13).
 */
function view(mailbox: MailboxRow, addresses: readonly string[], role?: string) {
	return {
		id: mailbox.address,
		email: mailbox.address,
		addresses: addresses.length > 0 ? addresses : [mailbox.address],
		name: mailbox.displayName,
		settings: withSignatures(mailbox.settings, signaturesOf(mailbox.settings)),
		rev: mailbox.rev,
		...(role ? { role } : {}),
	};
}

/** The forwarding part of a mailbox's settings, in one shape whatever is stored. */
function forwardingOf(settings: unknown): { enabled: boolean; email: string } {
	const forwarding = (settings as { forwarding?: { enabled?: unknown; email?: unknown } } | null)
		?.forwarding;
	return {
		enabled: forwarding?.enabled === true,
		email: typeof forwarding?.email === "string" ? forwarding.email.trim().toLowerCase() : "",
	};
}

export const mailboxes = new Hono<ApiContext>();

mailboxes.get("/api/v1/mailboxes", async (c) => {
	const mine = await mailboxesOf(c.env.DB, c.var.user.id);
	const addresses = await addressesOfMany(
		c.env.DB,
		mine.map((m) => m.id),
	);
	return c.json(mine.map((m) => view(m, addresses.get(m.id) ?? [], m.role)));
});

mailboxes.post("/api/v1/mailboxes", async (c) => {
	const parsed = CreateBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	const address = mailboxAddressFor(parsed.data.email);
	if (address === null) {
		return c.json({ error: "Not a valid mailbox address", code: "MAILBOX_ADDRESS" }, 400);
	}

	const domain = address.slice(address.indexOf("@") + 1);
	if (!configuredDomains(c.env.DOMAINS).includes(domain)) {
		return c.json(
			{ error: "This instance does not handle mail for that domain", code: "DOMAIN_NOT_HANDLED" },
			400,
		);
	}
	const allowed = ((c.env.EMAIL_ADDRESSES ?? []) as string[]).map((a) => a.toLowerCase());
	if (allowed.length > 0 && !allowed.includes(address)) {
		return c.json(
			{
				error: "Mailbox creation is restricted to configured EMAIL_ADDRESSES",
				code: "ADDRESS_NOT_LISTED",
			},
			403,
		);
	}
	// The address the instance's own notices come from is no mailbox's (ADR-0042, question 4).
	if (address === noticeAddress(c.env)) {
		return c.json(
			{ error: "That address is the one the instance's notices come from", code: "NOTICE_ADDRESS" },
			400,
		);
	}

	// A mailbox's settings carry no `forwarding` and no `autoReply` (ADR-0008, decision 12):
	// nothing forwards, and the automatic reply is an object of its own in the mailbox
	// (`./rules`). A value an older mailbox has stored under either key is read by nothing.
	const { forwarding: _forwarding, autoReply: _autoReply, ...given } = parsed.data.settings ?? {};
	// A new mailbox has no signature, and its settings are held to what a save is (ADR-0022).
	const signatures = parseSignatures(given, {});
	if (signatures === null) return c.json(INVALID, 400);
	const settings = withSignatures({ fromName: parsed.data.name, ...given }, signatures);
	if (JSON.stringify(settings).length > MAX_SETTINGS_BYTES) {
		return c.json({ error: "Settings are too large", code: "TOO_LARGE" }, 400);
	}
	const result = await createMailbox(c.env.DB, {
		address,
		displayName: parsed.data.name,
		settings,
		ownerUserId: parsed.data.ownerUserId ?? c.var.user.id,
		createdBy: c.var.user.id,
	});
	if (!result.ok) {
		return result.reason === "exists"
			? c.json({ error: "Mailbox already exists", code: "MAILBOX_EXISTS" }, 409)
			: c.json({ error: "No such user", code: "NO_SUCH_PERSON" }, 400);
	}
	// Make the mailbox object now, named by the mailbox's id in the instance's place, and tell it
	// which mailbox it is: the address it sends as is read from that, never from its name
	// (ADR-0029, decisions 3 and 5). Its folders exist before the first message arrives.
	if (
		(await mailboxStub(c.env, result.mailbox).identify(result.mailbox.id, address)) === "conflict"
	) {
		throw new Error("A new mailbox's object already says it is another mailbox");
	}
	return c.json(view(result.mailbox, [address]), 201);
});

mailboxes.get("/api/v1/mailboxes/:mailboxId", async (c) =>
	c.json(view(c.var.mailbox, await addressesOf(c.env.DB, c.var.mailbox.id), c.var.mailbox.role)),
);

mailboxes.put("/api/v1/mailboxes/:mailboxId", async (c) => {
	const parsed = SettingsBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	if (JSON.stringify(parsed.data.settings).length > MAX_SETTINGS_BYTES) {
		return c.json({ error: "Settings are too large", code: "TOO_LARGE" }, 400);
	}
	const mailbox = c.var.mailbox;
	// A save replaces the whole object, so one made on an older copy would undo what was saved
	// since (#32). It must be made on the copy the guard read, so the forwarding compare below
	// is against what is replaced; the write compares the same `rev` again, in one transaction.
	if (parsed.data.rev !== mailbox.rev) return c.json(STALE, 409);
	// The signatures are checked whole, against the ones stored (ADR-0022, decision 5): a save
	// that names an id the Worker did not make, or a default that names no signature, changes
	// nothing. They are written in the new form only, so the old key goes at this save.
	const signatures = parseSignatures(parsed.data.settings, mailbox.settings);
	if (signatures === null) return c.json(INVALID, 400);
	// Changing where a mailbox forwards its mail is how mail is quietly taken: it needs fresh
	// proof. The other settings do not.
	const before = forwardingOf(mailbox.settings);
	const after = forwardingOf(parsed.data.settings);
	if ((before.enabled !== after.enabled || before.email !== after.email) && !c.var.fresh) {
		return c.json(NOT_FRESH, 403);
	}
	// What is stored is what was compared: forwarding in its one shape, never the raw value.
	const settings = withSignatures({ ...parsed.data.settings, forwarding: after }, signatures);
	if (JSON.stringify(settings).length > MAX_SETTINGS_BYTES) {
		return c.json({ error: "Settings are too large", code: "TOO_LARGE" }, 400);
	}
	const saved = await updateMailboxSettings(
		c.env.DB,
		mailbox.id,
		settings,
		mailbox.rev,
		c.var.user.id,
		mailbox.address,
	);
	if (!saved) return c.json(STALE, 409);
	// The settings are in the index, so the mailbox object is told that they changed: it is
	// the one change to a mailbox that is not made in it (ADR-0013, decision 6).
	await settingsSaved(c.var.mailboxStub);
	return c.json(
		view(
			{ ...mailbox, settings, rev: mailbox.rev + 1 },
			await addressesOf(c.env.DB, mailbox.id),
			mailbox.role,
		),
	);
});

/** The kinds of object a mailbox has, as the report counts them. */
const KINDS = ["originals", "files", "arrivals", "exports"] as const;

/**
 * Deleting a mailbox deletes its mail (rule S13) and says what it removed (ADR-0032, decisions 15
 * and 16). Objects go before rows (ADR-0015, decision 22): the keys of every file, every
 * original, every arrival and every export are read, the objects are deleted a thousand at a
 * time, and only then is the mailbox object emptied, its rows counted by table in the same call;
 * then what reached it meanwhile goes, and whatever is still listed under the mailbox's prefix.
 * **The check**: the object is asked again and must hold no message, file, arrival or export, and
 * the bucket listed by the prefix must return nothing. Only then do the index row, its
 * memberships, keys' grants and owners' marks go, counted in the same batch, with one audit
 * record that keeps the counts. The answer is the report. A failure on the way, or a check that
 * finds anything, leaves the index row: the answer is 500 with the report so far and
 * `DELETE_UNFINISHED`, and deleting again goes on from what is left.
 */
mailboxes.delete("/api/v1/mailboxes/:mailboxId", async (c) => {
	const mailbox = c.var.mailbox;
	const report: Omit<DeletionReport, "index"> & { index: DeletionReport["index"] | null } = {
		rows: {},
		objects: { originals: 0, files: 0, arrivals: 0, exports: 0, unnamed: 0 },
		index: null,
		kept: { audit: true },
		checked: { rowsLeft: -1, objectsListed: -1 },
	};
	const unfinished = () =>
		c.json(
			{
				error: "The mailbox was not wholly deleted. Delete it again to finish.",
				code: DELETE_UNFINISHED_CODE,
				report,
			},
			500,
		);
	try {
		const keys = await c.var.mailboxStub.allKeys();
		for (const kind of KINDS) {
			await deleteObjects(c.env.BUCKET, keys[kind]);
			report.objects[kind] += keys[kind].length;
		}
		// What reached the mailbox while its objects were deleted is named by the purge itself,
		// which also closes every connection of the open app (ADR-0013, decision 12).
		const { late, rows } = await c.var.mailboxStub.purge();
		report.rows = rows;
		for (const kind of KINDS) {
			const gone = new Set(keys[kind]);
			const more = late[kind].filter((key) => !gone.has(key));
			await deleteObjects(c.env.BUCKET, more);
			report.objects[kind] += more.length;
		}
		// Every key made since ADR-0029 begins with the mailbox's id, so one listing shows whether
		// anything of it is left; what is found is deleted and counted (decision 13). Old keys
		// without the prefix were named by the rows above.
		report.objects.unnamed = await deleteUnder(c.env.BUCKET, mailbox.id);
		report.checked.rowsLeft = await c.var.mailboxStub.rowsLeft();
		report.checked.objectsListed = await listedUnder(c.env.BUCKET, mailbox.id);
	} catch (error) {
		log.error("mailbox.delete_unfinished", errorFields(error));
		return unfinished();
	}
	if (report.checked.rowsLeft !== 0 || report.checked.objectsListed !== 0) {
		log.error("mailbox.delete_unfinished", {
			rowsLeft: report.checked.rowsLeft,
			objectsListed: report.checked.objectsListed,
		});
		return unfinished();
	}
	const removed = { rows: report.rows, objects: report.objects };
	report.index = await deleteMailbox(c.env.DB, mailbox.id, c.var.user.id, mailbox.address, removed);
	return c.json(report as DeletionReport, 200);
});
