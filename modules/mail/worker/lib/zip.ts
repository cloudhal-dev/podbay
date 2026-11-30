// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The records of a zip archive, written by Podbay itself (ADR-0032, decision 2): what an export
 * is made of, piece by piece, so that no step ever holds the archive.
 *
 * The format is PKWARE's APPNOTE 6.3.10. Every entry is stored, without compression (method 0).
 * Its local header carries no checksum and no size: bit 3 of its flags says that both follow its
 * data, in a data descriptor (section 4.3.9), so an entry is written as its bytes are read. The
 * central directory at the end repeats each entry with its checksum, its size and where its
 * header is. A size, an offset or a count that does not fit the classic fields is written in the
 * ZIP64 records (sections 4.3.14, 4.3.15, 4.5.3): an archive past 4 GiB or of 65,535 entries or
 * more opens all the same. An entry itself is never as large as 4 GiB (a message is at most
 * 25 MiB; the manifest is held under the limit), so its descriptor keeps the four-byte sizes.
 *
 * Pure functions: no binding, no storage, no clock.
 */

/** A field of four bytes that says "the value is in the ZIP64 record". */
export const ZIP64_MARK = 0xffffffff;
/** A field of two bytes that says the same of a count. */
export const ZIP64_COUNT = 0xffff;
/** The largest an entry's data may be here: its descriptor has four-byte sizes. */
export const MAX_ENTRY_BYTES = ZIP64_MARK - 1;

/** Bit 3: the checksum and the sizes follow the data, in a descriptor. */
const FLAGS = 0x0008;
const STORED = 0;
/** 2.0: a stored entry. 4.5: an entry or an archive with ZIP64 records. */
const VERSION = 20;
const VERSION_ZIP64 = 45;

const LOCAL = 0x04034b50;
const DESCRIPTOR = 0x08074b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;

// ── CRC-32 (the polynomial of APPNOTE 4.4.7), eight bytes at a time ──

const TABLES: Uint32Array[] = (() => {
	const first = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		first[n] = c >>> 0;
	}
	const tables = [first];
	for (let t = 1; t < 8; t++) {
		const previous = tables[t - 1] as Uint32Array;
		const next = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			next[n] = (first[(previous[n] as number) & 0xff] as number) ^ ((previous[n] as number) >>> 8);
		}
		tables.push(next);
	}
	return tables;
})();

/**
 * The CRC-32 of `bytes`, going on from `crc`, the checksum of what came before (0 for none). So
 * an entry's checksum is computed a chunk at a time, and kept between steps as a number.
 */
export function crc32(bytes: Uint8Array, crc = 0): number {
	const [t0, t1, t2, t3, t4, t5, t6, t7] = TABLES as [
		Uint32Array,
		Uint32Array,
		Uint32Array,
		Uint32Array,
		Uint32Array,
		Uint32Array,
		Uint32Array,
		Uint32Array,
	];
	let c = ~crc >>> 0;
	let i = 0;
	const whole = bytes.length - (bytes.length % 8);
	while (i < whole) {
		const a =
			(c ^
				((bytes[i] as number) |
					((bytes[i + 1] as number) << 8) |
					((bytes[i + 2] as number) << 16) |
					((bytes[i + 3] as number) << 24))) >>>
			0;
		c =
			(t7[a & 0xff] as number) ^
			(t6[(a >>> 8) & 0xff] as number) ^
			(t5[(a >>> 16) & 0xff] as number) ^
			(t4[a >>> 24] as number) ^
			(t3[bytes[i + 4] as number] as number) ^
			(t2[bytes[i + 5] as number] as number) ^
			(t1[bytes[i + 6] as number] as number) ^
			(t0[bytes[i + 7] as number] as number);
		i += 8;
	}
	while (i < bytes.length) {
		c = (t0[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8);
		i++;
	}
	return ~c >>> 0;
}

// ── Records ──────────────────────────────────────────────────────

/** A writer of little-endian fields into a buffer of a known length. */
class Fields {
	readonly bytes: Uint8Array;
	readonly #view: DataView;
	#at = 0;
	constructor(length: number) {
		this.bytes = new Uint8Array(length);
		this.#view = new DataView(this.bytes.buffer);
	}
	u16(value: number): this {
		this.#view.setUint16(this.#at, value, true);
		this.#at += 2;
		return this;
	}
	u32(value: number): this {
		this.#view.setUint32(this.#at, value >>> 0, true);
		this.#at += 4;
		return this;
	}
	u64(value: number): this {
		this.#view.setBigUint64(this.#at, BigInt(value), true);
		this.#at += 8;
		return this;
	}
	raw(bytes: Uint8Array): this {
		this.bytes.set(bytes, this.#at);
		this.#at += bytes.length;
		return this;
	}
}

/** The time of an entry as MS-DOS writes it (APPNOTE 4.4.6), in UTC: two fields, time and date. */
export function dosTime(iso: string): { time: number; date: number } {
	const at = new Date(iso);
	if (Number.isNaN(at.getTime()) || at.getUTCFullYear() < 1980) return { time: 0, date: 0x21 };
	return {
		time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | Math.floor(at.getUTCSeconds() / 2),
		date: ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
	};
}

const ascii = (name: string): Uint8Array => {
	if (!/^[\x21-\x7e]+$/.test(name)) throw new Error("An entry's name is Podbay's, in ASCII");
	return new TextEncoder().encode(name);
};

/** The header that comes before an entry's data: its name, and no checksum or size yet. */
export function localHeader(name: string, time: { time: number; date: number }): Uint8Array {
	const encoded = ascii(name);
	return new Fields(30 + encoded.length)
		.u32(LOCAL)
		.u16(VERSION)
		.u16(FLAGS)
		.u16(STORED)
		.u16(time.time)
		.u16(time.date)
		.u32(0)
		.u32(0)
		.u32(0)
		.u16(encoded.length)
		.u16(0)
		.raw(encoded).bytes;
}

/** The descriptor that follows an entry's data: its checksum and its size, twice (stored). */
export function dataDescriptor(crc: number, size: number): Uint8Array {
	if (size > MAX_ENTRY_BYTES) throw new Error("An entry is never this large");
	return new Fields(16).u32(DESCRIPTOR).u32(crc).u32(size).u32(size).bytes;
}

/** One entry as the central directory has it. */
export interface Entry {
	name: string;
	crc: number;
	size: number;
	/** Where its local header begins, in the archive. */
	offset: number;
	time: { time: number; date: number };
}

/** An entry's line of the central directory, with a ZIP64 field when its offset needs one. */
export function centralEntry(entry: Entry): Uint8Array {
	const encoded = ascii(entry.name);
	if (entry.size > MAX_ENTRY_BYTES) throw new Error("An entry is never this large");
	const far = entry.offset >= ZIP64_MARK;
	// The ZIP64 extra field (APPNOTE 4.5.3): its id, its length, and the offset alone, since
	// only the offset is marked.
	const extra = far ? 4 + 8 : 0;
	const fields = new Fields(46 + encoded.length + extra)
		.u32(CENTRAL)
		.u16(VERSION_ZIP64)
		.u16(far ? VERSION_ZIP64 : VERSION)
		.u16(FLAGS)
		.u16(STORED)
		.u16(entry.time.time)
		.u16(entry.time.date)
		.u32(entry.crc)
		.u32(entry.size)
		.u32(entry.size)
		.u16(encoded.length)
		.u16(extra)
		.u16(0)
		.u16(0)
		.u16(0)
		.u32(0)
		.u32(far ? ZIP64_MARK : entry.offset)
		.raw(encoded);
	if (far) fields.u16(0x0001).u16(8).u64(entry.offset);
	return fields.bytes;
}

/** Whether the end of an archive needs the ZIP64 records. */
export function needsZip64(count: number, directoryOffset: number, directorySize: number): boolean {
	return count >= ZIP64_COUNT || directoryOffset >= ZIP64_MARK || directorySize >= ZIP64_MARK;
}

/**
 * The end of the archive, after the central directory: the ZIP64 end record and its locator
 * when a count, an offset or a size needs them, and always the classic end record, whose fields
 * then say "see ZIP64".
 */
export function endRecords(
	count: number,
	directoryOffset: number,
	directorySize: number,
): Uint8Array {
	const classic = (wide: boolean) =>
		new Fields(22)
			.u32(END)
			.u16(0)
			.u16(0)
			.u16(wide ? ZIP64_COUNT : count)
			.u16(wide ? ZIP64_COUNT : count)
			.u32(wide ? ZIP64_MARK : directorySize)
			.u32(wide ? ZIP64_MARK : directoryOffset)
			.u16(0).bytes;
	if (!needsZip64(count, directoryOffset, directorySize)) return classic(false);
	const end64At = directoryOffset + directorySize;
	const end64 = new Fields(56)
		.u32(END64)
		.u64(44)
		.u16(VERSION_ZIP64)
		.u16(VERSION_ZIP64)
		.u32(0)
		.u32(0)
		.u64(count)
		.u64(count)
		.u64(directorySize)
		.u64(directoryOffset).bytes;
	const locator = new Fields(20).u32(LOCATOR64).u32(0).u64(end64At).u32(1).bytes;
	const all = new Uint8Array(end64.length + locator.length + 22);
	all.set(end64, 0);
	all.set(locator, end64.length);
	all.set(classic(true), end64.length + locator.length);
	return all;
}

// ── Names inside the archive (ADR-0032, decision 4) ──────────────

/** The places a message can be in, as a name of the archive: letters only. */
const PLACE = /^[a-z]+$/;

/** The day a message was stored, as eight digits, or eight zeros for a time Podbay did not write. */
export function dayOf(date: string | null): string {
	const time = date !== null && /^\d{4}-\d{2}-\d{2}T/.test(date) ? Date.parse(date) : Number.NaN;
	return Number.isNaN(time)
		? "00000000"
		: new Date(time).toISOString().slice(0, 10).replaceAll("-", "");
}

/**
 * The name of a message's file in the archive: `<place>/<day>-<twelve letters and digits>.eml`.
 * The place is the message's place id, which Podbay names; the twelve characters are the first
 * letters and digits of the message's id. Nothing of the subject, the sender, a file or a label.
 * `taken` is how many names before it would have been the same: the end of the twelve is then a
 * count, so two messages never share a name.
 */
export function entryName(place: string, date: string | null, id: string, taken = 0): string {
	const where = PLACE.test(place) ? place : "other";
	let short = id
		.toLowerCase()
		.replace(/[^a-z0-9]/g, "")
		.slice(0, 12)
		.padEnd(12, "0");
	if (taken > 0) {
		const count = taken.toString(36);
		short = short.slice(0, 12 - count.length) + count;
	}
	return `${where}/${dayOf(date)}-${short}.eml`;
}

/** The name every entry of the archive has: the pattern a test holds each name to. */
export const ENTRY_NAME = /^[a-z]+\/\d{8}-[a-z0-9]{12}\.eml$/;

/** The manifest's name inside the archive. */
export const MANIFEST_NAME = "manifest.json";

// ── Base64 in lines (RFC 2045, section 6.8) ──────────────────────

/** The bytes of a line of base64: 76 characters for 57 bytes, and CRLF. */
export const LINE_BYTES = 57;
const LINE_OUT = 78;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const CODES = new TextEncoder().encode(ALPHABET);
const PAD = 61;

/** How many bytes `size` bytes take as base64 lines. */
export function base64Length(size: number): number {
	const whole = Math.floor(size / LINE_BYTES);
	const rest = size % LINE_BYTES;
	return whole * LINE_OUT + (rest > 0 ? Math.ceil(rest / 3) * 4 + 2 : 0);
}

/**
 * `bytes` as base64 lines, each ending with CRLF. A chunk that is not the last of its file is a
 * whole number of lines (`LINE_BYTES` each), so the lines of a file read a chunk at a time are
 * the lines of the whole.
 */
export function base64Lines(bytes: Uint8Array): Uint8Array {
	const out = new Uint8Array(base64Length(bytes.length));
	let o = 0;
	for (let start = 0; start < bytes.length; start += LINE_BYTES) {
		const end = Math.min(start + LINE_BYTES, bytes.length);
		for (let i = start; i < end; i += 3) {
			const a = bytes[i] as number;
			const b = i + 1 < end ? (bytes[i + 1] as number) : 0;
			const c = i + 2 < end ? (bytes[i + 2] as number) : 0;
			out[o++] = CODES[a >> 2] as number;
			out[o++] = CODES[((a & 3) << 4) | (b >> 4)] as number;
			out[o++] = i + 1 < end ? (CODES[((b & 15) << 2) | (c >> 6)] as number) : PAD;
			out[o++] = i + 2 < end ? (CODES[c & 63] as number) : PAD;
		}
		out[o++] = 13;
		out[o++] = 10;
	}
	return out;
}
