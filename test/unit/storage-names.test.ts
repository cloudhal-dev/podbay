// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * ADR-0029: an instance has one place, and storage is named by ids that say nothing. The pure
 * parts: the place a configuration names, the one function that names a mailbox's objects, the
 * keys of the bucket, and the static check that holds each to its one file.
 */
import { describe, expect, it } from "vitest";
import { fileKey, fileKeys } from "../../modules/mail/worker/durableObject/drafts.ts";
import {
	agentRoute,
	type MailboxName,
	mailboxStub,
} from "../../modules/mail/worker/lib/mailbox-rpc.ts";
import {
	EXPORT_KEY,
	FILE_KEY,
	MAILBOX_ID,
	mailboxPrefix,
	newExportKey,
	newFileKey,
	newRawKey,
	OLD_RAW_KEY,
	RAW_KEY,
	withoutFileKeys,
} from "../../modules/mail/worker/lib/storage-keys.ts";
import { DEFAULT_PLACE, PLACES, parsePlace } from "../../packages/contract/place.ts";
import { IDENTITY, KEYS, NAMING, storageProblems } from "../../scripts/checks/storage.ts";

const ID = "mbx_0b7c2e4a-1d3f-4c5b-8a9e-0f1e2d3c4b5a";
/** Source text with placeholders: `#{x}` is written for the placeholder of `x`. */
const code = (text: string) => text.replaceAll("#{", "$" + "{");
const NEW: MailboxName = { id: ID, address: "desk@example.com", objectName: ID };
const OLD: MailboxName = { id: ID, address: "desk@example.com", objectName: null };

/** A namespace that records how it was asked for an object. */
function namespace(calls: string[], where = "plain") {
	const space = {
		idFromName: (name: string) => {
			calls.push(`${where}:${name}`);
			return name;
		},
		get: (id: string) => ({ id }),
		jurisdiction: (place: string) => namespace(calls, place),
	};
	return space;
}

function envOf(place: string | undefined) {
	const calls: string[] = [];
	const env = {
		MAILBOX: namespace(calls),
		EMAIL_AGENT: namespace(calls),
		DATA_PLACE: place,
	} as unknown as Parameters<typeof mailboxStub>[0];
	return { env, calls };
}

describe("the place an instance's data rests in", () => {
	it("is one of none, eu, us and fedramp, none by default, and nothing else", () => {
		expect([...PLACES]).toEqual(["none", "eu", "us", "fedramp"]);
		expect(DEFAULT_PLACE).toBe("none");
		for (const place of PLACES) expect(parsePlace(place)).toBe(place);
		expect(parsePlace(undefined)).toBe("none");
		for (const wrong of ["EU", " eu", "fedramp-high", "de", "", "null", 1, true]) {
			expect(parsePlace(wrong), String(wrong)).toBeNull();
		}
	});
});

describe("the one function that names a mailbox's objects", () => {
	it("names a mailbox made since by its id, never by its address", () => {
		const { env, calls } = envOf("none");
		mailboxStub(env, NEW);
		expect(calls).toEqual([`plain:${ID}`]);
	});

	it("names it inside the instance's place", () => {
		for (const place of ["eu", "us", "fedramp"]) {
			const { env, calls } = envOf(place);
			mailboxStub(env, NEW);
			expect(calls).toEqual([`${place}:${ID}`]);
		}
	});

	it("names a mailbox made before by its address, with no jurisdiction, whatever the place", () => {
		for (const place of ["none", "eu"]) {
			const { env, calls } = envOf(place);
			mailboxStub(env, OLD);
			expect(calls).toEqual(["plain:desk@example.com"]);
		}
	});

	it("names the assistant's object the same way, and routes it with the same name and place", () => {
		const { env, calls } = envOf("eu");
		expect(agentRoute(env, NEW)).toEqual({ name: ID, jurisdiction: "eu" });
		expect(agentRoute(env, OLD)).toEqual({ name: "desk@example.com", jurisdiction: undefined });
		expect(calls).toEqual([]);
	});

	it("reaches nothing with a place Podbay does not offer", () => {
		const { env } = envOf("fedramp-high");
		expect(() => mailboxStub(env, NEW)).toThrow();
	});
});

describe("the keys of the bucket", () => {
	it("are the mailbox's id, a kind and 32 hexadecimal characters from random bytes", () => {
		const raws = new Set(Array.from({ length: 100 }, () => newRawKey(ID)));
		const files = new Set(Array.from({ length: 100 }, () => newFileKey(ID)));
		const exports = new Set(Array.from({ length: 100 }, () => newExportKey(ID)));
		expect(raws.size).toBe(100);
		expect(files.size).toBe(100);
		expect(exports.size).toBe(100);
		for (const key of exports) {
			expect(key).toMatch(EXPORT_KEY);
			expect(key.startsWith(mailboxPrefix(ID))).toBe(true);
		}
		for (const key of raws) expect(key).toMatch(RAW_KEY);
		for (const key of files) {
			expect(key).toMatch(FILE_KEY);
			expect(key.startsWith(mailboxPrefix(ID))).toBe(true);
			expect(key).not.toContain("@");
		}
		expect(ID).toMatch(MAILBOX_ID);
		expect(`raw/${"a".repeat(32)}`).toMatch(OLD_RAW_KEY);
		expect(`raw/${"a".repeat(32)}`).not.toMatch(RAW_KEY);
	});

	it("never take anything but a mailbox's id as their prefix", () => {
		for (const wrong of ["desk@example.com", "mbx_", "mbx_../x", `${ID}/`, "", ID.toUpperCase()]) {
			expect(() => newFileKey(wrong), wrong).toThrow();
			expect(() => newRawKey(wrong), wrong).toThrow();
			expect(() => newExportKey(wrong), wrong).toThrow();
		}
	});

	it("are read from a file's row; a row stored before keeps the key it had", () => {
		const row = { id: "f1", email_id: "m1", filename: "a@b.test x.pdf" };
		const key = newFileKey(ID);
		expect(fileKey({ ...row, storage_key: key })).toBe(key);
		expect(fileKey({ ...row, storage_key: null })).toBe("attachments/m1/f1/a@b.test x.pdf");
		expect(fileKey({ ...row, storage_key: "" })).toBe("attachments/m1/f1/a@b.test x.pdf");
	});

	it("to delete a file are both keys of a move that was stopped half way", () => {
		const row = { id: "f1", email_id: "m1", filename: "a.pdf" };
		const next = newFileKey(ID);
		expect(fileKeys({ ...row, storage_key: null, storage_key_next: next })).toEqual([
			"attachments/m1/f1/a.pdf",
			next,
		]);
		expect(fileKeys({ ...row, storage_key: next, storage_key_next: null })).toEqual([next]);
	});

	it("never leave the Worker in a person's answer about a message", () => {
		const message = {
			id: "m1",
			attachments: [
				{ id: "f1", filename: "a.pdf", storage_key: newFileKey(ID), storage_key_next: "x" },
			],
		};
		const shown = withoutFileKeys(message);
		expect(JSON.stringify(shown)).not.toContain(ID);
		expect(shown.attachments[0]).toEqual({ id: "f1", filename: "a.pdf" });
		expect(withoutFileKeys(null)).toBeNull();
		expect(withoutFileKeys({ id: "m2" })).toEqual({ id: "m2" });
	});
});

describe("pnpm static storage", () => {
	it("refuses a Durable Object named anywhere but the one function", () => {
		const file = "modules/mail/worker/routes/live.ts";
		for (const call of [
			"env.MAILBOX.idFromName(address)",
			"env.MAILBOX.getByName(address)",
			"env.EMAIL_AGENT.jurisdiction('eu')",
			"env.MAILBOX.newUniqueId()",
			"env.MAILBOX.idFromString(id)",
		]) {
			expect(storageProblems(file, `const x = ${call};`), call).toHaveLength(1);
		}
		expect(storageProblems(NAMING, "namespace.get(namespace.idFromName(name));")).toEqual([]);
		// The agents SDK names an object from the path it is handed: only the one function hands it.
		for (const call of [
			"await routeAgentRequest(c.req.raw, c.env)",
			"await getAgentByName(env.EMAIL_AGENT, address)",
			"await routePartykitRequest(request, env)",
			"await getServerByName(env.EMAIL_AGENT, address)",
		]) {
			expect(
				storageProblems("apps/podbay/workers/app.ts", `const x = ${call};`),
				call,
			).toHaveLength(1);
			expect(storageProblems(NAMING, `const x = ${call};`), call).toEqual([]);
		}
		// Prose about it is not a call.
		expect(storageProblems(file, "// never idFromName(address) here\nconst y = 1;")).toEqual([]);
	});

	it("refuses an object's name read anywhere but its identity", () => {
		const file = "modules/mail/worker/durableObject/leaving.ts";
		expect(storageProblems(file, "const address = ctx.id.name;")).toHaveLength(1);
		expect(storageProblems(IDENTITY, "const name = ctx.id.name;")).toEqual([]);
	});

	it("refuses a key built from parts anywhere on the Worker's side but the one file", () => {
		const file = "modules/mail/worker/arrival.ts";
		// Source text as a file would hold it; `#` stands for the dollar of a placeholder here.
		for (const built of [
			code("`attachments/#{id}/#{file}`"),
			code("`#{prefix}raw/#{hex}`"),
			code("`#{prefix}file/#{hex}`"),
			code("`#{prefix}export/#{hex}`"),
		]) {
			expect(storageProblems(file, `const key = ${built};`), built).toHaveLength(1);
			expect(storageProblems(KEYS, `const key = ${built};`), built).toEqual([]);
		}
		// The app builds addresses of routes, never keys.
		expect(
			storageProblems(
				"modules/mail/app/services/api.ts",
				code("const url = `/emails/#{id}/attachments/#{file}`;"),
			),
		).toEqual([]);
	});
});
