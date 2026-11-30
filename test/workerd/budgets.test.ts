// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * D13, the budget of an arrival: the largest message the handler takes (MAX_ORIGINAL_BYTES,
 * 25 MiB) is filed with its original whole, within a bound of time, as a long text and as one
 * large attached file. Since ADR-0030 the `email` handler stores the original and the inbound
 * queue's consumer parses and files it; the bound is on the two together.
 *
 * What the bound is. The local runtime's clock moves while code computes (a busy loop of 33 ms
 * was measured as 33 ms on 2026-11-30), so the time measured here is the handler's whole time in
 * the local runtime, its CPU and its local storage together. It is not the platform's count of
 * CPU time, which no local run gives. How it was chosen: on the machine it was set on (8 GB,
 * 2026-11-30) the long text took about 450 ms and the large file about 650 ms, of which parsing
 * the message once is about 150 ms. The bound, 4 s, is six times the slower of the two, so a
 * slower runner or a busy machine does not make the test fail; a handler that takes six times
 * as long on a large message does (seen: the message parsed 31 times took 4.9 s and 5.3 s).
 * It does not catch a handler that became twice as slow.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { MAX_ORIGINAL_BYTES } from "../../modules/mail/shared/original.ts";
import { Browser, createMailbox, inbound, migrate, setupOwner } from "./helpers.ts";
import { receive } from "./queue-helpers.ts";
import { rowsOf } from "./sending-helpers.ts";

/** The bound of time on filing the largest message, in milliseconds. */
const BOUND_MS = 4_000;

const owner = new Browser();

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	expect((await owner.signIn("owner@example.com")).status).toBe(200);
});

/** A message of exactly `size` bytes: its head, then `fill` repeated, cut to fit. */
function exactly(size: number, head: string[], fill: string, tail: string[]): string {
	const start = `${head.join("\r\n")}\r\n`;
	const end = tail.length === 0 ? "" : `\r\n${tail.join("\r\n")}\r\n`;
	const room = size - start.length - end.length;
	const body = fill.repeat(Math.floor(room / fill.length));
	// The rest is spaces at the end of the body, which change nothing a reader sees.
	return `${start}${body}${" ".repeat(room - body.length)}${end}`;
}

async function file(address: string, raw: string): Promise<{ ms: number; rejected: string[] }> {
	expect(new TextEncoder().encode(raw).byteLength).toBe(MAX_ORIGINAL_BYTES);
	const { message, rejections } = inbound(address, raw);
	const started = performance.now();
	const ctx = createExecutionContext();
	// The handler stores the original, and the queue's consumer parses and files it (ADR-0030):
	// the bound is on both together, the whole way a message takes.
	await receive(message, env, ctx);
	await waitOnExecutionContext(ctx);
	return { ms: performance.now() - started, rejected: rejections };
}

describe("the email handler on the largest message it takes", () => {
	it("files a long text, with its original whole, within the bound", async () => {
		const address = "long@example.com";
		expect((await createMailbox(owner.cookie, address)).status).toBe(201);
		const raw = exactly(
			MAX_ORIGINAL_BYTES,
			["From: ada@sender.test", `To: ${address}`, "Subject: Long", "MIME-Version: 1.0", ""],
			"Every line of this letter is the same line.\r\n",
			[],
		);
		const { ms, rejected } = await file(address, raw);
		expect(rejected).toEqual([]);
		// The whole message is parsed; a text larger than a row holds is then filed with its
		// original as one that could not be read, which is how the handler files it.
		const rows = await rowsOf<{ raw_size: number; unparsed: string | null }>(
			address,
			"SELECT raw_size, unparsed FROM emails",
		);
		expect(rows).toEqual([{ raw_size: MAX_ORIGINAL_BYTES, unparsed: "too_large" }]);
		expect(ms, `filed in ${Math.round(ms)} ms`).toBeLessThan(BOUND_MS);
	});

	it("files one large attached file whole within the bound", async () => {
		const address = "file@example.com";
		expect((await createMailbox(owner.cookie, address)).status).toBe(201);
		const boundary = "b-large";
		// 57 bytes are one line of 76 characters, as mail writes base64.
		const line = `${btoa("0123456789abcdef0123456789abcdef0123456789abcdef012345678")}\r\n`;
		const raw = exactly(
			MAX_ORIGINAL_BYTES,
			[
				"From: ada@sender.test",
				`To: ${address}`,
				"Subject: Large file",
				"MIME-Version: 1.0",
				`Content-Type: multipart/mixed; boundary="${boundary}"`,
				"",
				`--${boundary}`,
				"Content-Type: text/plain; charset=utf-8",
				"",
				"The file is attached.",
				`--${boundary}`,
				'Content-Type: application/octet-stream; name="large.bin"',
				'Content-Disposition: attachment; filename="large.bin"',
				"Content-Transfer-Encoding: base64",
				"",
			],
			line,
			[`--${boundary}--`],
		);
		const { ms, rejected } = await file(address, raw);
		expect(rejected).toEqual([]);
		const files = await rowsOf<{ filename: string; size: number }>(
			address,
			"SELECT filename, size FROM attachments",
		);
		expect(files).toHaveLength(1);
		expect(files[0]?.filename).toBe("large.bin");
		// Each line of 78 bytes carries 57 of the file: the file is most of the message.
		expect(files[0]?.size).toBeGreaterThan((MAX_ORIGINAL_BYTES * 57) / 78 - 64 * 1024);
		expect(ms, `filed in ${Math.round(ms)} ms`).toBeLessThan(BOUND_MS);
	});
});
