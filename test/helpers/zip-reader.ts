// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A reader of zip archives for the tests of exports (ADR-0032), written from PKWARE's APPNOTE
 * 6.3.10 and from nothing of Podbay's writer: it starts at the end, as an unpacking program does,
 * finds the ZIP64 records when the classic end record says to, walks the central directory, and
 * for each entry checks its local header, reads its data and compares the checksum the archive
 * states with one it computes by the function it is given (Node's own `zlib.crc32` in the unit
 * tests), and the descriptor after the data with both. Anything it does not expect throws.
 *
 * It reads by ranges, so an archive in the bucket is never held whole by the test either.
 */

export interface ReadEntry {
	name: string;
	crc: number;
	size: number;
	offset: number;
	/** The entry's bytes, read when asked for. */
	data(): Promise<Uint8Array>;
}

export interface ReadArchive {
	entries: ReadEntry[];
	zip64: boolean;
}

type Read = (offset: number, length: number) => Promise<Uint8Array> | Uint8Array;

const u16 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint16(at, true);
const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at, true);
const u64 = (b: Uint8Array, at: number) =>
	Number(new DataView(b.buffer, b.byteOffset).getBigUint64(at, true));

function expectSignature(bytes: Uint8Array, at: number, signature: number, what: string) {
	const found = u32(bytes, at);
	if (found !== signature) {
		throw new Error(`${what}: signature ${found.toString(16)}, not ${signature.toString(16)}`);
	}
}

/** Reads the archive of `size` bytes, checking every record and every checksum. */
export async function readZip(
	read: Read,
	size: number,
	crc: (bytes: Uint8Array) => number,
): Promise<ReadArchive> {
	if (size < 22) throw new Error("too short to be an archive");
	const end = await read(size - 22, 22);
	expectSignature(end, 0, 0x06054b50, "end of central directory");
	if (u16(end, 20) !== 0) throw new Error("an archive comment, which Podbay never writes");
	let count = u16(end, 10);
	let directorySize = u32(end, 12);
	let directoryOffset = u32(end, 16);
	if (u16(end, 8) !== count) throw new Error("the counts of the end record differ");
	const zip64 = count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff;
	let directoryEnd = size - 22;
	if (zip64) {
		const locator = await read(size - 22 - 20, 20);
		expectSignature(locator, 0, 0x07064b50, "ZIP64 end locator");
		const end64At = u64(locator, 8);
		if (u32(locator, 16) !== 1) throw new Error("an archive on more than one disk");
		const end64 = await read(end64At, 56);
		expectSignature(end64, 0, 0x06064b50, "ZIP64 end record");
		if (u64(end64, 4) !== 44) throw new Error("a ZIP64 end record of another size");
		count = u64(end64, 32);
		if (u64(end64, 24) !== count) throw new Error("the counts of the ZIP64 record differ");
		directorySize = u64(end64, 40);
		directoryOffset = u64(end64, 48);
		directoryEnd = end64At;
		if (end64At + 56 !== size - 22 - 20) throw new Error("something between the end records");
	}
	if (directoryOffset + directorySize !== directoryEnd) {
		throw new Error("the central directory does not end where the end records begin");
	}
	const directory = await read(directoryOffset, directorySize);
	const entries: ReadEntry[] = [];
	let at = 0;
	for (let i = 0; i < count; i++) {
		expectSignature(directory, at, 0x02014b50, `central entry ${i}`);
		const flags = u16(directory, at + 8);
		if ((flags & 0x0008) === 0) throw new Error("an entry without its data descriptor");
		if (u16(directory, at + 10) !== 0) throw new Error("an entry that is not stored");
		const entryCrc = u32(directory, at + 16);
		const compressed = u32(directory, at + 20);
		const uncompressed = u32(directory, at + 24);
		if (compressed !== uncompressed) throw new Error("a stored entry whose two sizes differ");
		const nameLength = u16(directory, at + 28);
		const extraLength = u16(directory, at + 30);
		const commentLength = u16(directory, at + 32);
		let offset = u32(directory, at + 42);
		const name = new TextDecoder("utf-8", { fatal: true }).decode(
			directory.subarray(at + 46, at + 46 + nameLength),
		);
		let extra = at + 46 + nameLength;
		const extraEnd = extra + extraLength;
		while (extra < extraEnd) {
			const id = u16(directory, extra);
			const length = u16(directory, extra + 2);
			if (id === 0x0001) {
				let field = extra + 4;
				if (uncompressed === 0xffffffff || compressed === 0xffffffff) {
					throw new Error("an entry past 4 GiB, which Podbay never writes");
				}
				if (offset === 0xffffffff) {
					offset = u64(directory, field);
					field += 8;
				}
				if (field > extra + 4 + length) throw new Error("a ZIP64 field too short");
			}
			extra += 4 + length;
		}
		if (offset === 0xffffffff) throw new Error("an offset marked for ZIP64 without its field");
		at = extraEnd + commentLength;
		const local = await read(offset, 30 + nameLength);
		expectSignature(local, 0, 0x04034b50, `local header of ${name}`);
		if ((u16(local, 6) & 0x0008) === 0) throw new Error("a local header without bit 3");
		if (u16(local, 8) !== 0) throw new Error("a local header that is not stored");
		if (u16(local, 26) !== nameLength) throw new Error("a local name of another length");
		const localName = new TextDecoder().decode(local.subarray(30, 30 + nameLength));
		if (localName !== name) throw new Error(`a local name "${localName}" for "${name}"`);
		const dataAt = offset + 30 + nameLength + u16(local, 28);
		const descriptor = await read(dataAt + uncompressed, 16);
		expectSignature(descriptor, 0, 0x08074b50, `descriptor of ${name}`);
		if (u32(descriptor, 4) !== entryCrc) throw new Error(`the descriptor's checksum of ${name}`);
		if (u32(descriptor, 8) !== uncompressed || u32(descriptor, 12) !== uncompressed) {
			throw new Error(`the descriptor's sizes of ${name}`);
		}
		entries.push({
			name,
			crc: entryCrc,
			size: uncompressed,
			offset,
			async data() {
				const bytes = uncompressed === 0 ? new Uint8Array(0) : await read(dataAt, uncompressed);
				if (crc(bytes) >>> 0 !== entryCrc) throw new Error(`the checksum of ${name} is wrong`);
				return bytes;
			},
		});
	}
	if (at !== directorySize) throw new Error("the central directory has more than its entries");
	return { entries, zip64 };
}
