// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: which attached pictures the app offers to show, and which bytes it draws (ADR-0028,
 * decisions 3, 4 and 8; boundary B2). The name, the declared type, the size and the bytes are
 * a stranger's; the browser test of the viewer is in apps/podbay/test/e2e/attachments.spec.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	fetchPicture,
	MAX_SHOWN_PICTURE_BYTES,
	offersShow,
	PICTURE_KINDS,
	pictureKind,
	pictureOf,
} from "../../modules/mail/app/lib/pictures";
import { isShowableImage } from "../../modules/mail/shared/attachment-risk.ts";

const bytes = (...parts: (number[] | string)[]): Uint8Array =>
	new Uint8Array(
		parts.flatMap((part) =>
			typeof part === "string" ? [...part].map((c) => c.charCodeAt(0)) : part,
		),
	);

/** The first bytes of a file of each kind, padded so that every one is 32 bytes long. */
const pad = (head: Uint8Array) => {
	const out = new Uint8Array(32);
	out.set(head);
	return out;
};
const PNG = pad(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 13], "IHDR"));
const JPEG = pad(bytes([0xff, 0xd8, 0xff, 0xe0], [0, 16], "JFIF"));
const GIF87 = pad(bytes("GIF87a"));
const GIF89 = pad(bytes("GIF89a"));
const WEBP = pad(bytes("RIFF", [24, 0, 0, 0], "WEBPVP8 "));
const AVIF = pad(bytes([0, 0, 0, 28], "ftyp", "avif", [0, 0, 0, 0], "avifmif1miaf"));
const AVIF_COMPATIBLE = pad(bytes([0, 0, 0, 24], "ftyp", "mif1", [0, 0, 0, 0], "miafavis"));
const BMP = pad(bytes("BM", [32, 0, 0, 0]));
const SVG = pad(bytes('<svg xmlns="http://www.w3.org/'));
const HTML = pad(bytes("<!doctype html><script>alert(1)"));
const SVG_WITH_BOM = pad(bytes([0xef, 0xbb, 0xbf], "<svg onload=alert(1)>"));

const OF_KIND: [string, Uint8Array][] = [
	["image/png", PNG],
	["image/jpeg", JPEG],
	["image/gif", GIF87],
	["image/gif", GIF89],
	["image/webp", WEBP],
	["image/avif", AVIF],
	["image/avif", AVIF_COMPATIBLE],
	["image/bmp", BMP],
];

const file = (mimetype: string, size = 32, filename = "photo") => ({ filename, mimetype, size });

describe("which files offer Show (decision 3)", () => {
	it("the kinds with a signature are exactly the image kinds isShowableImage names", () => {
		const candidates = [
			...Object.keys(PICTURE_KINDS),
			"image/svg+xml",
			"image/tiff",
			"image/x-icon",
			"image/heic",
			"image/jpg",
			"image/apng",
			"application/pdf",
			"text/plain",
		];
		expect(candidates.filter((type) => isShowableImage(type)).sort()).toEqual(
			Object.keys(PICTURE_KINDS).sort(),
		);
	});

	it.each(Object.keys(PICTURE_KINDS))("a %s picture of a plain name is offered", (type) => {
		expect(offersShow(file(type, 1024, "holiday photo"), "inbox")).toBe(true);
	});

	it.each([
		"image/svg+xml",
		"image/svg+xml; charset=utf-8",
		"IMAGE/SVG+XML",
		"image/tiff",
		"image/x-icon",
		"image/heic",
		"image/jpg",
		"application/pdf",
		"text/html",
		"",
	])("a file declared %j is not offered: only the plain kinds, never SVG", (type) => {
		expect(offersShow(file(type, 1024, "photo.png"), "inbox")).toBe(false);
	});

	it("the declared type is read as isShowableImage reads it", () => {
		expect(pictureKind(" Image/PNG ; name=x")?.type).toBe("image/png");
		expect(pictureKind("image/png+svg")).toBeNull();
		expect(pictureKind("image/svg+xml")).toBeNull();
		expect(pictureKind("toString")).toBeNull();
		expect(pictureKind("image/constructor")).toBeNull();
	});

	it.each(["setup.png.exe", "logo.svg", "page.html", "photos.zip", "gpj‮exe.png"])(
		"a picture whose name %j can do harm is not offered",
		(filename) => {
			expect(offersShow(file("image/png", 1024, filename), "inbox")).toBe(false);
		},
	);

	it("a picture of at most 20 MiB is offered, one byte more is not", () => {
		expect(MAX_SHOWN_PICTURE_BYTES).toBe(20 * 1024 * 1024);
		expect(offersShow(file("image/png", MAX_SHOWN_PICTURE_BYTES), "inbox")).toBe(true);
		expect(offersShow(file("image/png", MAX_SHOWN_PICTURE_BYTES + 1), "inbox")).toBe(false);
		expect(offersShow(file("image/png", 25 * 1024 * 1024), "inbox")).toBe(false);
	});

	it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
		"a size of %s is not offered",
		(size) => {
			expect(offersShow(file("image/png", size), "inbox")).toBe(false);
		},
	);

	it("in Spam nothing is offered (decision 8), and a message moved out of it is offered again", () => {
		expect(offersShow(file("image/png"), "spam")).toBe(false);
		for (const place of ["inbox", "archive", "trash", "sent", "draft", "a-label-folder"])
			expect(offersShow(file("image/png"), place), place).toBe(true);
	});

	it("a message whose place is not known is not known to be outside Spam, and offers nothing", () => {
		for (const place of [undefined, null, ""])
			expect(offersShow(file("image/png"), place), String(place)).toBe(false);
	});
});

describe("which bytes are drawn (decision 4)", () => {
	it.each(OF_KIND)("bytes that begin as a %s does are drawn", (type, content) => {
		const picture = pictureOf(file(type, content.length), content);
		expect(picture).not.toBeNull();
		expect(picture?.size).toBe(content.length);
	});

	it.each(OF_KIND)(
		"each kind's signature is its own: %s refuses every other kind's bytes",
		(type, own) => {
			for (const [other, content] of OF_KIND) {
				if (other === type) continue;
				expect(pictureOf(file(type, content.length), content), `${other} as ${type}`).toBeNull();
			}
			expect(pictureOf(file(type, own.length), own)).not.toBeNull();
		},
	);

	it.each(Object.keys(PICTURE_KINDS))(
		"a file declared %s whose bytes are an SVG or a page is not drawn",
		(type) => {
			for (const content of [SVG, HTML, SVG_WITH_BOM])
				expect(pictureOf(file(type, content.length), content)).toBeNull();
		},
	);

	it("bytes too short to hold a signature are not drawn", () => {
		expect(pictureOf(file("image/png", 0), new Uint8Array())).toBeNull();
		expect(pictureOf(file("image/png", 4), PNG.slice(0, 4))).toBeNull();
		expect(pictureOf(file("image/webp", 8), WEBP.slice(0, 8))).toBeNull();
		expect(pictureOf(file("image/avif", 12), AVIF.slice(0, 12))).toBeNull();
	});

	it("an AVIF box that claims more than the file holds, or less than a brand, is not drawn", () => {
		const long = AVIF.slice();
		long[3] = 200;
		expect(pictureOf(file("image/avif", long.length), long)).toBeNull();
		const short = AVIF.slice();
		short[3] = 8;
		expect(pictureOf(file("image/avif", short.length), short)).toBeNull();
		const otherBrand = pad(bytes([0, 0, 0, 24], "ftyp", "heic", [0, 0, 0, 0], "mif1heic"));
		expect(pictureOf(file("image/avif", otherBrand.length), otherBrand)).toBeNull();
	});

	it("bytes of another number than the row says are not drawn", () => {
		expect(pictureOf(file("image/png", PNG.length + 1), PNG)).toBeNull();
		expect(pictureOf(file("image/png", PNG.length - 1), PNG)).toBeNull();
		expect(pictureOf(file("image/png", PNG.length), PNG)).not.toBeNull();
	});

	it("bytes over the limit are not drawn, even when the row says as many", () => {
		const big = new Uint8Array(MAX_SHOWN_PICTURE_BYTES + 1);
		big.set(PNG);
		expect(pictureOf(file("image/png", big.length), big)).toBeNull();
	});

	it("the picture's type is the app's own word for its kind, never the declared text", () => {
		const picture = pictureOf(file("IMAGE/PNG; name=evil.svg", PNG.length), PNG);
		expect(picture?.type).toBe("image/png");
	});

	it("an SVG is never drawn, whatever its bytes", () => {
		expect(pictureOf(file("image/svg+xml", SVG.length), SVG)).toBeNull();
		expect(pictureOf(file("image/svg+xml", PNG.length), PNG)).toBeNull();
	});
});

describe("fetching a picture", () => {
	afterEach(() => vi.unstubAllGlobals());

	const answer = (body: Uint8Array, init: ResponseInit = {}) => {
		const fetched = vi.fn(async () => new Response(body.slice(), init));
		vi.stubGlobal("fetch", fetched);
		return fetched;
	};

	it("the type is the app's own, whatever the server or the sender said", async () => {
		answer(PNG, { headers: { "content-type": "image/svg+xml" } });
		const picture = await fetchPicture("/a", file("image/png", PNG.length));
		expect(picture?.type).toBe("image/png");
	});

	it("a failed fetch, an answer that is not 200 and bytes that are not the kind's draw nothing", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				throw new TypeError("offline");
			}),
		);
		expect(await fetchPicture("/a", file("image/png", PNG.length))).toBeNull();
		answer(PNG, { status: 409 });
		expect(await fetchPicture("/a", file("image/png", PNG.length))).toBeNull();
		answer(SVG, { headers: { "content-type": "image/png" } });
		expect(await fetchPicture("/a", file("image/png", SVG.length))).toBeNull();
	});

	it("a file that is not a plain kind is never fetched", async () => {
		const fetched = answer(SVG);
		expect(await fetchPicture("/a", file("image/svg+xml", SVG.length))).toBeNull();
		expect(fetched).not.toHaveBeenCalled();
	});
});
