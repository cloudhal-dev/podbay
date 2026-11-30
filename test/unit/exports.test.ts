/**
 * Tier 0: the export of a mailbox, as pure code (ADR-0032; boundary B8).
 *
 * - the archive is zip as the standard has it: Node's own CRC-32 agrees with Podbay's, an archive
 *   made of Podbay's records opens with a reader written from the standard alone, and every entry
 *   holds exactly the bytes that went in, an original's binary bytes included;
 * - one past 4 GiB and of more than 65,535 entries opens all the same, by the ZIP64 records;
 * - a name inside the archive is Podbay's, whatever the message holds;
 * - a message without an original is rebuilt as a standard message: its fields, its body and
 *   its files read back by a mail parser, nothing a stranger put in a field becomes a header,
 *   and Bcc is written only for mail the mailbox wrote;
 * - the name the archive is saved under, and that the mailbox's alarm stays the one setter.
 */
import { existsSync, readFileSync } from "node:fs";
import { crc32 as nodeCrc32 } from "node:zlib";
import PostalMime from "postal-mime";
import { describe, expect, it } from "vitest";
import { exportFileName } from "../../modules/mail/shared/exports.ts";
import { abortUpload, noSuchUpload } from "../../modules/mail/worker/durableObject/exports.ts";
import { type EntryPlan, rebuild } from "../../modules/mail/worker/lib/rebuilt.ts";
import {
	base64Length,
	base64Lines,
	centralEntry,
	crc32,
	dataDescriptor,
	dosTime,
	ENTRY_NAME,
	endRecords,
	entryName,
	LINE_BYTES,
	localHeader,
	MANIFEST_NAME,
} from "../../modules/mail/worker/lib/zip.ts";
import { repoFiles } from "../../scripts/checks/lib.ts";
import { readZip } from "../helpers/zip-reader.ts";

const TIME = dosTime("2026-11-30T12:34:56.000Z");
const nodeCrc = (bytes: Uint8Array) => nodeCrc32(bytes) >>> 0;

/** Random bytes of a length, not one of them chosen. */
function noise(length: number, seed = 1): Uint8Array {
	const out = new Uint8Array(length);
	let x = seed;
	for (let i = 0; i < length; i++) {
		x = (x * 1103515245 + 12345) >>> 0;
		out[i] = x >>> 24;
	}
	return out;
}

/**
 * An archive written from Podbay's records, as a list of pieces at their offsets. A piece may be
 * the same array as another: an archive of thousands of copies of one message holds it once.
 */
class Pieces {
	readonly pieces: { at: number; bytes: Uint8Array }[] = [];
	size = 0;
	put(bytes: Uint8Array) {
		if (bytes.length > 0) this.pieces.push({ at: this.size, bytes });
		this.size += bytes.length;
	}
	read = (offset: number, length: number): Uint8Array => {
		const out = new Uint8Array(length);
		let lo = 0;
		let hi = this.pieces.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if ((this.pieces[mid]?.at ?? 0) <= offset) lo = mid;
			else hi = mid - 1;
		}
		let filled = 0;
		for (let i = lo; filled < length && i < this.pieces.length; i++) {
			const piece = this.pieces[i] as { at: number; bytes: Uint8Array };
			const from = offset + filled - piece.at;
			const take = Math.min(piece.bytes.length - from, length - filled);
			out.set(piece.bytes.subarray(from, from + take), filled);
			filled += take;
		}
		if (filled !== length) throw new Error("read past the end");
		return out;
	};
	whole(): Uint8Array {
		return this.read(0, this.size);
	}
}

/** Writes entries as the export does: header, data, descriptor; then the directory and the end. */
function archive(entries: { name: string; data: Uint8Array; crc?: number }[]): Pieces {
	const out = new Pieces();
	const lines: Uint8Array[] = [];
	for (const entry of entries) {
		const offset = out.size;
		out.put(localHeader(entry.name, TIME));
		out.put(entry.data);
		const crc = entry.crc ?? crc32(entry.data);
		out.put(dataDescriptor(crc, entry.data.length));
		lines.push(
			centralEntry({ name: entry.name, crc, size: entry.data.length, offset, time: TIME }),
		);
	}
	const directoryAt = out.size;
	for (const line of lines) out.put(line);
	out.put(endRecords(entries.length, directoryAt, out.size - directoryAt));
	return out;
}

describe("the checksum", () => {
	it("is Node's own CRC-32, of every length and taken a chunk at a time", () => {
		for (const length of [0, 1, 7, 8, 9, 63, 64, 65, 1000, 65_536 + 3]) {
			const bytes = noise(length, length + 1);
			expect(crc32(bytes), String(length)).toBe(nodeCrc(bytes));
			let running = 0;
			for (let at = 0; at < length; at += 13) running = crc32(bytes.subarray(at, at + 13), running);
			expect(running, `${length} in chunks`).toBe(nodeCrc(bytes));
		}
	});
});

describe("the archive", () => {
	it("opens with a reader written from the standard, and holds the exact bytes of an original", async () => {
		// An original as it arrived: CRLF and bare LF, a NUL, bytes that are not UTF-8.
		const original = new Uint8Array([
			...new TextEncoder().encode("From: a@sender.test\r\nSubject: x\r\n\r\nline\nline\r\n"),
			0,
			0xff,
			0xfe,
			0x80,
			...noise(70_000, 7),
		]);
		const manifest = new TextEncoder().encode(JSON.stringify({ format: 1, files: [] }));
		const written = archive([
			{ name: "inbox/20261130-abcdef012345.eml", data: original },
			{ name: "sent/20261129-000000000000.eml", data: new Uint8Array(0) },
			{ name: MANIFEST_NAME, data: manifest },
		]);
		const read = await readZip(written.read, written.size, nodeCrc);
		expect(read.zip64).toBe(false);
		expect(read.entries.map((entry) => entry.name)).toEqual([
			"inbox/20261130-abcdef012345.eml",
			"sent/20261129-000000000000.eml",
			MANIFEST_NAME,
		]);
		expect(Buffer.from(await (read.entries[0] as { data(): Promise<Uint8Array> }).data())).toEqual(
			Buffer.from(original),
		);
		expect(await read.entries[1]?.data()).toEqual(new Uint8Array(0));
		expect(Buffer.from((await read.entries[2]?.data()) ?? [])).toEqual(Buffer.from(manifest));
	});

	it("is refused by the reader when a checksum or a record is wrong", async () => {
		const data = noise(100);
		const wrong = archive([
			{ name: "inbox/20261130-aaaaaaaaaaaa.eml", data, crc: crc32(data) ^ 1 },
		]);
		const read = await readZip(wrong.read, wrong.size, nodeCrc);
		await expect(read.entries[0]?.data()).rejects.toThrow(/checksum/);
		const bytes = archive([{ name: "inbox/20261130-aaaaaaaaaaaa.eml", data }]).whole();
		bytes[0] = 0;
		await expect(
			readZip((at, n) => bytes.subarray(at, at + n), bytes.length, nodeCrc),
		).rejects.toThrow(/local header/);
	});

	it("past 4 GiB and of more than 65,535 entries opens by its ZIP64 records", async () => {
		// One message of 64 KiB, written 70,000 times: 4.58 GB, held once.
		const message = noise(64 * 1024, 3);
		const crc = crc32(message);
		const count = 70_000;
		const written = archive(
			Array.from({ length: count }, (_value, n) => ({
				name: entryName("archive", "2026-11-30T00:00:00.000Z", `m${String(n).padStart(11, "0")}`),
				data: message,
				crc,
			})),
		);
		expect(written.size).toBeGreaterThan(2 ** 32);
		const read = await readZip(written.read, written.size, nodeCrc);
		expect(read.zip64).toBe(true);
		expect(read.entries).toHaveLength(count);
		const last = read.entries.at(-1);
		expect(last?.offset).toBeGreaterThan(2 ** 32);
		// The first and the last are read back whole and their checksums computed by Node.
		expect(Buffer.from((await read.entries[0]?.data()) ?? [])).toEqual(Buffer.from(message));
		expect(Buffer.from((await last?.data()) ?? [])).toEqual(Buffer.from(message));
		for (const entry of read.entries) {
			expect(entry.crc).toBe(nodeCrc(message));
			expect(entry.size).toBe(message.length);
		}
	}, 120_000);

	it("writes the classic end alone while nothing needs ZIP64, and both past either limit", () => {
		expect(endRecords(65_534, 100, 100)).toHaveLength(22);
		expect(endRecords(65_535, 100, 100)).toHaveLength(98);
		expect(endRecords(1, 2 ** 32, 100)).toHaveLength(98);
		expect(
			centralEntry({ name: "a/x", crc: 0, size: 0, offset: 2 ** 32 - 2, time: TIME }),
		).toHaveLength(49);
		expect(
			centralEntry({ name: "a/x", crc: 0, size: 0, offset: 2 ** 32 - 1, time: TIME }),
		).toHaveLength(61);
	});
});

describe("a name inside the archive", () => {
	const HOSTILE = [
		"../../etc/passwd",
		"a/b\\c",
		"nul\u0000here",
		"line\r\nbreak",
		"Ünïcödé‮gpj.exe",
		"",
		"x".repeat(500),
	];

	it("is Podbay's alone: a place, a day and twelve letters and digits of the id", () => {
		for (const id of HOSTILE) {
			for (const place of ["inbox", "../x", "Spam", "", "trash"]) {
				for (const date of ["2026-11-30T10:00:00.000Z", "Mon, 30 Nov", null]) {
					const name = entryName(place, date, id);
					expect(name, `${place} ${id}`).toMatch(ENTRY_NAME);
					expect(name).not.toContain("..");
				}
			}
		}
		expect(entryName("inbox", "2026-11-30T10:00:00.000Z", "4F1C-9a0b-77zz-12")).toBe(
			"inbox/20261130-4f1c9a0b77zz.eml",
		);
		expect(entryName("../x", null, "ab")).toBe("other/00000000-ab0000000000.eml");
	});

	it("is told apart by a count when two messages would share one, and stays of the same form", () => {
		// As the export names an entry (`nameFor` in export-steps.ts): the count goes up until the
		// name is no other entry's. A count can spell the end of the first name, so it is asked.
		const names = new Set<string>();
		for (let n = 0; n < 50; n++) {
			let taken = 0;
			let name = entryName("inbox", "2026-11-30T10:00:00.000Z", "same-id-every-time", taken);
			while (names.has(name)) {
				taken += 1;
				name = entryName("inbox", "2026-11-30T10:00:00.000Z", "same-id-every-time", taken);
			}
			expect(name).toMatch(ENTRY_NAME);
			names.add(name);
		}
		expect(names.size).toBe(50);
		// The count 29 is "t", the last letter of the first name: the same name, which is why it is asked.
		expect(entryName("inbox", null, "same-id-every-time", 29)).toBe(
			entryName("inbox", null, "same-id-every-time", 0),
		);
	});

	it("is refused by the writer when it is not plain ASCII", () => {
		expect(() => localHeader("inbox/ü.eml", TIME)).toThrow();
		expect(() => localHeader("inbox/a b\n.eml", TIME)).toThrow();
	});
});

describe("base64 in lines", () => {
	it("decodes to the bytes, in lines of 76, and chunks of whole lines join into the whole", () => {
		const bytes = noise(LINE_BYTES * 10 + 7, 9);
		const whole = new TextDecoder().decode(base64Lines(bytes));
		expect(Buffer.from(whole.replaceAll("\r\n", ""), "base64")).toEqual(Buffer.from(bytes));
		for (const line of whole.split("\r\n").slice(0, -1))
			expect(line.length).toBeLessThanOrEqual(76);
		const chunked =
			new TextDecoder().decode(base64Lines(bytes.subarray(0, LINE_BYTES * 4))) +
			new TextDecoder().decode(base64Lines(bytes.subarray(LINE_BYTES * 4)));
		expect(chunked).toBe(whole);
		expect(base64Lines(bytes)).toHaveLength(base64Length(bytes.length));
	});
});

/** A rebuilt message made whole, its files read as the export reads them. */
function made(plan: EntryPlan, files: Record<string, Uint8Array>): Uint8Array {
	const parts: Uint8Array[] = [plan.head];
	for (const segment of plan.rest) {
		if (segment.kind === "text") parts.push(new TextEncoder().encode(segment.text));
		else parts.push(base64Lines(files[segment.key] ?? new Uint8Array(0)));
	}
	return Buffer.concat(parts);
}

describe("a message without an original", () => {
	const row = {
		id: "m1",
		subject: "Grüße\r\nBcc: stolen@evil.test",
		sender: "desk@example.com",
		recipient: "ada@elsewhere.test, bob@elsewhere.test",
		cc: "carol@elsewhere.test",
		bcc: "hidden@elsewhere.test",
		recipient_names: JSON.stringify({
			"ada@elsewhere.test": "Ada Lovelace",
			"bob@elsewhere.test": "Bülent Öz",
		}),
		date: "2026-11-30T10:00:00.000Z",
		message_id: "abc@example.com",
		in_reply_to: "before@elsewhere.test",
		email_references: JSON.stringify(["first@elsewhere.test", "before@elsewhere.test"]),
		body: "<p>Hello <b>there</b></p>",
		raw_headers: JSON.stringify([{ key: "from", value: "The Desk <desk@example.com>" }]),
	};
	const file = noise(5000, 11);
	const files = [
		{
			filename: '../report "final".pdf\r\nX: y',
			mimetype: "application/pdf",
			content_id: null,
			disposition: "attachment",
			size: file.length,
			key: "k1",
		},
	];

	it("is rebuilt as a standard message a mail parser reads back whole", async () => {
		const bytes = made(rebuild(row, files, true), { k1: file });
		const parsed = await PostalMime.parse(bytes);
		expect(parsed.from?.address).toBe("desk@example.com");
		expect(parsed.from?.name).toBe("The Desk");
		expect(parsed.to?.map((one) => one.address)).toEqual([
			"ada@elsewhere.test",
			"bob@elsewhere.test",
		]);
		expect(parsed.to?.map((one) => one.name)).toEqual(["Ada Lovelace", "Bülent Öz"]);
		expect(parsed.cc?.map((one) => one.address)).toEqual(["carol@elsewhere.test"]);
		expect(parsed.bcc?.map((one) => one.address)).toEqual(["hidden@elsewhere.test"]);
		expect(parsed.messageId).toBe("<abc@example.com>");
		expect(parsed.inReplyTo).toBe("<before@elsewhere.test>");
		expect(parsed.html).toContain("<b>there</b>");
		expect(parsed.text).toContain("Hello");
		expect(parsed.date).toBe("2026-11-30T10:00:00.000Z");
		expect(parsed.attachments).toHaveLength(1);
		expect(Buffer.from(parsed.attachments[0]?.content as ArrayBuffer)).toEqual(Buffer.from(file));
		expect(parsed.attachments[0]?.mimeType).toBe("application/pdf");
	});

	it("keeps what a stranger put in a field out of the headers", async () => {
		const bytes = made(rebuild(row, files, false), { k1: file });
		const text = new TextDecoder().decode(bytes);
		const head = text.slice(0, text.indexOf("\r\n\r\n"));
		// The subject is one field, its line break gone; nothing became a header of its own.
		expect(head).not.toMatch(/^Bcc:/m);
		expect(text).not.toMatch(/^X: y/m);
		const parsed = await PostalMime.parse(bytes);
		expect(parsed.subject).toBe("Grüße  Bcc: stolen@evil.test");
		// Mail the mailbox did not write has no Bcc.
		expect(parsed.bcc ?? []).toEqual([]);
		for (const line of text.split("\r\n")) expect(line.length).toBeLessThanOrEqual(998);
		expect(text).not.toMatch(/[^\r]\n/);
	});

	it("leaves out an address that is not plainly one", async () => {
		const odd = { ...row, recipient: "ok@elsewhere.test, <bad>@x, two words@x, a@b\r\nX: y" };
		const parsed = await PostalMime.parse(made(rebuild(odd, [], true), {}));
		expect(parsed.to?.map((one) => one.address)).toEqual(["ok@elsewhere.test"]);
	});
});

describe("an upload that is aborted", () => {
	const said = (message: string) => new Error(message);
	const upload = (fails: Error | null) =>
		({
			abort: () => (fails === null ? Promise.resolve() : Promise.reject(fails)),
		}) as unknown as R2MultipartUpload;

	it("is closed when the bucket says it does not exist (R2 code 10024), and by nothing else", async () => {
		const gone = said(
			"abortMultipartUpload: Multipart upload does not exist or was aborted. (10024)",
		);
		expect(noSuchUpload(gone)).toBe(true);
		await expect(abortUpload(upload(gone))).resolves.toBeUndefined();
		await expect(abortUpload(upload(null))).resolves.toBeUndefined();
		// Any other answer is thrown, so the row keeps naming the upload and it is aborted again.
		for (const other of [
			said("abortMultipartUpload: We encountered an internal error. Please try again. (10001)"),
			said("Network connection lost."),
			said("(10024) is not at the end here"),
		]) {
			expect(noSuchUpload(other), other.message).toBe(false);
			await expect(abortUpload(upload(other))).rejects.toBe(other);
		}
		expect(noSuchUpload("(10024)")).toBe(false);
	});
});

describe("the archive's name", () => {
	it("is Podbay's: the day the export started, and nothing of the mailbox", () => {
		expect(exportFileName("2026-11-30T23:59:00.000Z")).toBe("mailbox-export-20261130.zip");
		expect(exportFileName("not a time")).toBe("mailbox-export-00000000.zip");
	});
});

describe("the mailbox's alarm", () => {
	it("is set by one function: no shipped file but alarm.ts sets it (ADR-0016; ADR-0032, decision 6)", () => {
		const setters = repoFiles()
			.filter(
				(file) => /^(workers|modules|packages|shared)\/.*\.ts$/.test(file) && existsSync(file),
			)
			.filter((file) => /\.setAlarm\s*\(/.test(readFileSync(file, "utf8")));
		expect(setters).toEqual(["modules/mail/worker/durableObject/alarm.ts"]);
	});
});
