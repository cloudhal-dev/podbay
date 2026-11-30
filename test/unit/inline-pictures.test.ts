// @vitest-environment jsdom
// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: a picture put into the text of a message (ADR-0044; boundaries B2 and B6).
 *
 * - its kind is read from its first bytes, by the rule the app and the Worker share, and a
 *   declared type plays no part: a file that says PNG and is an SVG or a page is no picture;
 * - a source of the text is never `data:` or `blob:`, however it is written, and a `cid:` names
 *   a picture of the message;
 * - pasted markup reaches the editor without a remote picture (said), with a `data:` one turned
 *   into a file to upload, and the editor keeps only `cid:` (a draft never holds `blob:`);
 * - a picture's text starts as its file's name and is plain text of at most 250 characters, and
 *   the text part of a message shows it in brackets.
 *
 * The routes are tested in the Workers runtime (test/workerd/inline-pictures.test.ts), and the
 * writing window in a browser (apps/podbay/test/e2e/inline-pictures.spec.ts).
 */
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { messageExtensions } from "../../modules/mail/app/components/editor/extensions.ts";
import { htmlOf } from "../../modules/mail/app/components/editor/html.ts";
import type { PictureSupport } from "../../modules/mail/app/components/editor/picture-node.ts";
import {
	PICTURE_WAYS,
	pictureWays,
} from "../../modules/mail/app/components/editor/picture-ways.ts";
import { cidOf } from "../../modules/mail/app/lib/cid.ts";
import {
	cleanPaste,
	cleanPastedHtml,
	fileOfDataAddress,
	type PasteDesk,
} from "../../modules/mail/app/lib/pasted-pictures.ts";
import { PictureShelf } from "../../modules/mail/app/lib/picture-shelf.ts";
import { isShowableImage } from "../../modules/mail/shared/attachment-risk.ts";
import { htmlToText, sentTextOf } from "../../modules/mail/shared/html-text.ts";
import { MAX_PICTURE_TEXT_CHARS, pictureText } from "../../modules/mail/shared/picture-kinds.ts";
import { PICTURE_SIGNATURES } from "../../modules/mail/shared/picture-signatures.ts";
import {
	INLINE_PICTURE_TYPES,
	inlinePictureKind,
	isPodbayContentId,
	MAX_PICTURE_BYTES,
	MAX_PICTURES_BYTES,
	newContentId,
	pictureFilename,
	pictureTextOf,
	sourceVerdict,
	srcsetSources,
	styleSources,
} from "../../modules/mail/shared/pictures.ts";

const bytes = (...parts: (number[] | string)[]): Uint8Array =>
	new Uint8Array(
		parts.flatMap((part) =>
			typeof part === "string" ? [...part].map((c) => c.charCodeAt(0)) : part,
		),
	);
const pad = (head: Uint8Array) => {
	const out = new Uint8Array(32);
	out.set(head);
	return out;
};
const PNG = pad(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 13], "IHDR"));
const JPEG = pad(bytes([0xff, 0xd8, 0xff, 0xe0], [0, 16], "JFIF"));
const GIF = pad(bytes("GIF89a"));
const WEBP = pad(bytes("RIFF", [24, 0, 0, 0], "WEBPVP8 "));
const AVIF = pad(bytes([0, 0, 0, 28], "ftyp", "avif", [0, 0, 0, 0], "avifmif1miaf"));
const BMP = pad(bytes("BM", [32, 0, 0, 0]));
const SVG = pad(bytes('<svg xmlns="http://www.w3.org/'));
const HTML = pad(bytes("<!doctype html><script>alert(1)"));

const ID = "0123456789abcdef0123456789abcdef@podbay.invalid";
const OTHER = "fedcba9876543210fedcba9876543210@podbay.invalid";
const PARTS = new Set([ID]);

describe("the kind of a picture in the text is read from its first bytes (decision 7)", () => {
	it.each([
		["image/png", PNG],
		["image/jpeg", JPEG],
		["image/gif", GIF],
		["image/webp", WEBP],
	])("bytes that begin as a %s does are that kind", (type, content) => {
		expect(inlinePictureKind(content)).toBe(type);
		// Only the first 16 bytes are read by the Worker: they are enough.
		expect(inlinePictureKind(content.slice(0, 16))).toBe(type);
	});

	it("only PNG, JPEG, GIF and WebP go into the text (question 1); AVIF and BMP are drawn, not sent so", () => {
		expect([...INLINE_PICTURE_TYPES].sort()).toEqual([
			"image/gif",
			"image/jpeg",
			"image/png",
			"image/webp",
		]);
		expect(inlinePictureKind(AVIF)).toBeNull();
		expect(inlinePictureKind(BMP)).toBeNull();
	});

	it("a file that says it is a PNG and is an SVG, a page or nothing is no picture", () => {
		// The rule reads bytes and nothing else: no declared type reaches it.
		expect(inlinePictureKind(SVG)).toBeNull();
		expect(inlinePictureKind(HTML)).toBeNull();
		expect(inlinePictureKind(new Uint8Array(0))).toBeNull();
		expect(inlinePictureKind(PNG.slice(0, 7))).toBeNull();
	});

	it("the one rule's kinds are the kinds the reader shows, never SVG", () => {
		expect(Object.keys(PICTURE_SIGNATURES).sort()).toEqual(
			Object.keys(PICTURE_SIGNATURES)
				.filter((type) => isShowableImage(type))
				.sort(),
		);
		expect(Object.keys(PICTURE_SIGNATURES)).not.toContain("image/svg+xml");
		for (const type of INLINE_PICTURE_TYPES) expect(PICTURE_SIGNATURES[type]).toBeDefined();
	});

	it("a picture is 2 MiB at most, and the pictures of a message 8 MiB (question 2)", () => {
		expect(MAX_PICTURE_BYTES).toBe(2 * 1024 * 1024);
		expect(MAX_PICTURES_BYTES).toBe(8 * 1024 * 1024);
	});
});

describe("a content id is 128 random bits at podbay.invalid (decision 6)", () => {
	it("is made of the random bytes and nothing else", () => {
		const made = newContentId((into) => into.fill(0xab));
		expect(made).toBe(`${"ab".repeat(16)}@podbay.invalid`);
		expect(isPodbayContentId(made)).toBe(true);
		expect(isPodbayContentId(newContentId((into) => crypto.getRandomValues(into)))).toBe(true);
	});

	it("two are not the same", () => {
		const one = newContentId((into) => crypto.getRandomValues(into));
		const two = newContentId((into) => crypto.getRandomValues(into));
		expect(one).not.toBe(two);
	});

	it.each(["logo", "x@podbay.invalid", `${"ab".repeat(16)}@example.com`, `<${ID}>`])(
		"%j is not one Podbay made",
		(value) => expect(isPodbayContentId(value)).toBe(false),
	);
});

describe("a source of the text (decision 9)", () => {
	it.each([
		"data:image/png;base64,iVBORw0KGgo=",
		"DATA:image/png;base64,AAAA",
		"  data:image/png;base64,AAAA",
		"da\nta:image/png;base64,AAAA",
		"da\tta:text/html,<script>",
		"&#100;ata:image/png;base64,AAAA",
		"&#x64;&#x61;&#x74;&#x61;:image/png;base64,AAAA",
		"data&colon;image/png;base64,AAAA",
		"data&#58image/png;base64,AAAA",
		"blob:https://podbay.cloudhal.dev/8d1e",
		"BLOB:null/1",
		"&unknown;ata:x",
		// Numeric references in forms a browser reads: leading zeros, no semicolon, anywhere.
		"&#x0000064;ata:image/png;base64,AAAA",
		"&#00000100;ata:image/png;base64,AAAA",
		"&#100ata:image/png;base64,AAAA",
		"&#X64;ata:x",
		"logo.png?size=&#49;",
		// After a scheme too: the app never writes one, so none is read.
		"https://example.com/logo.png?v=&#49;",
		`cid:${ID}&#32;`,
	])("%j is refused", (source) => {
		expect(sourceVerdict(source, PARTS)).toEqual({ is: "refused" });
	});

	it("a cid: of the message's own picture names it, with or without angle brackets", () => {
		expect(sourceVerdict(`cid:${ID}`, PARTS)).toEqual({ is: "picture", id: ID });
		expect(sourceVerdict(`CID:<${ID}>`, PARTS)).toEqual({ is: "picture", id: ID });
		expect(sourceVerdict(` cid:${ID.toUpperCase()}`, PARTS)).toEqual({ is: "picture", id: ID });
	});

	it("a cid: that names no picture of the message is refused", () => {
		expect(sourceVerdict(`cid:${OTHER}`, PARTS)).toEqual({ is: "refused" });
		expect(sourceVerdict("cid:", PARTS)).toEqual({ is: "refused" });
		expect(sourceVerdict(`cid:${ID}`, new Set())).toEqual({ is: "refused" });
	});

	it("a remote or relative address is left as it is (a signature's are not decided)", () => {
		expect(sourceVerdict("https://example.com/logo.png", PARTS)).toEqual({ is: "kept" });
		expect(sourceVerdict("logo.png", PARTS)).toEqual({ is: "kept" });
	});

	it("a srcset is read after its named references are decoded, and one with a numeric reference is refused whole", () => {
		expect(srcsetSources("data&colon;image/png;base64&comma;AAAA 2x")).toEqual([
			"data:image/png;base64&comma;AAAA",
		]);
		for (const source of srcsetSources("data&colon;image/png;base64,AAAA 2x")) {
			expect(sourceVerdict(source, PARTS)).toEqual({ is: "refused" });
		}
		const whole = srcsetSources("x.png 1x, &#x0000064;ata:image/png;base64,AAAA 2x");
		expect(whole).toEqual(["x.png 1x, &#x0000064;ata:image/png;base64,AAAA 2x"]);
		expect(sourceVerdict(whole[0] as string, PARTS)).toEqual({ is: "refused" });
	});

	it("CSS gives its url(…) addresses, and is refused whole for data:, blob:, an escape or a reference", () => {
		expect(styleSources(`background: url(cid:${ID}) no-repeat`)).toEqual([`cid:${ID}`]);
		expect(styleSources("background-image: url( 'https://example.com/a.png' )")).toEqual([
			"https://example.com/a.png",
		]);
		expect(styleSources("font-family: Georgia, serif; color: #333")).toEqual([]);
		for (const css of [
			"background: url(data:image/png;base64,AAAA)",
			'background: url("DATA:image/png;base64,AAAA")',
			"background: url(da/**/ta:image/png;base64,AAAA)",
			"background: url(\\64 ata:image/png;base64,AAAA)",
			'background-image: image-set("data:image/png;base64,AAAA" 1x)',
			'@import "data:text/css,x";',
			"background: url(blob:https://podbay.test/1)",
			"background: url(&#100;ata:x)",
			"background: url(data&colon;x)",
		]) {
			expect(styleSources(css), css).toBeNull();
		}
	});

	it("CSS is read in time that grows with its length, whatever a stranger wrote", () => {
		const long = 100_000;
		for (const css of [
			`url(${" ".repeat(long)}`,
			`url(${" ".repeat(long)}x`,
			"url(".repeat(long / 4),
			"/*".repeat(long / 2),
			`url("${"a".repeat(long)}`,
		]) {
			const started = performance.now();
			styleSources(css);
			expect(performance.now() - started, css.slice(0, 12)).toBeLessThan(250);
		}
		expect(styleSources(`url(${" ".repeat(long)}cid:${ID}   )`)).toEqual([`cid:${ID}`]);
		expect(styleSources("a /* b */ url( 'x.png' ) /* open")).toEqual(["x.png"]);
	});

	it("every address of a srcset is read", () => {
		expect(srcsetSources(`cid:${ID} 1x, data:image/png;base64,AAAA 2x`)).toEqual([
			`cid:${ID}`,
			"data:image/png;base64,AAAA",
		]);
		expect(srcsetSources("  ")).toEqual([]);
		expect(srcsetSources("a.png 1x,b.png (max-width: 1px, 2px) 2x , c.png,")).toEqual([
			"a.png",
			"b.png",
			"c.png",
		]);
	});
});

describe("the text for people who do not see a picture (question 4, decision 15)", () => {
	it("starts as the file's name without its extension", () => {
		expect(pictureTextOf("Harbour at dawn.jpg")).toBe("Harbour at dawn");
		expect(pictureTextOf("archive.tar.png")).toBe("archive.tar");
		expect(pictureTextOf("plain")).toBe("plain");
	});

	it("is none for a picture without a name, and the app says Picture", () => {
		expect(pictureTextOf("")).toBeNull();
		expect(pictureTextOf(null)).toBeNull();
		expect(pictureTextOf("   .png")).toBe(".png");
	});

	it("is plain text on one line, without marks that change how text reads, 250 characters at most", () => {
		expect(pictureText("a\nb\tc\u0000d")).toBe("a b c d");
		expect(pictureText("left\u202eright\u200b")).toBe("leftright");
		expect([...(pictureText("x".repeat(400)) ?? "")].length).toBe(MAX_PICTURE_TEXT_CHARS);
		expect(pictureText("  ")).toBeNull();
	});

	it("a pasted picture without a name is stored under the app's word and its kind", () => {
		expect(pictureFilename(null, "image/png", "Picture")).toBe("Picture.png");
		expect(pictureFilename("", "image/jpeg", "Resim")).toBe("Resim.jpg");
		expect(pictureFilename("holiday.webp", "image/webp", "Picture")).toBe("holiday.webp");
	});
});

describe("the text part shows a picture as its text in brackets (decision 11)", () => {
	it("writes each picture's text in brackets where it stands", () => {
		const html = `<p>Look:</p><p><img src="cid:${ID}" alt="Harbour at dawn"></p><p>Nice?</p>`;
		expect(sentTextOf(html)).toBe("Look:\n\n[Harbour at dawn]\n\nNice?");
	});

	it("a text that holds > or a quote stays whole, and character references are read once", () => {
		expect(sentTextOf(`<img src="cid:${ID}" alt="a > b &amp; c"> after`)).toBe("[a > b & c] after");
		expect(sentTextOf(`<img alt='it"s' src="cid:${ID}">`)).toBe('[it"s]');
	});

	it("a picture without a text is nothing, and other text forms are unchanged", () => {
		expect(sentTextOf(`<p>one<img src="cid:${ID}">two</p>`)).toBe("one two");
		expect(htmlToText(`<p>one<img src="cid:${ID}" alt="x">two</p>`)).toBe("one two");
	});
});

describe("pasted markup is cleaned before the editor parses it (decisions 12 and 13)", () => {
	const PNG_DATA = `data:image/png;base64,${btoa(String.fromCharCode(...PNG))}`;

	it("a remote picture is left out and said; nothing of it remains", () => {
		const cleaned = cleanPastedHtml(
			'<p>Hi <img src="https://tracker.example/p.gif" alt="x"> there</p>',
			() => false,
		);
		expect(cleaned.root.innerHTML).not.toContain("tracker.example");
		expect(cleaned.root.innerHTML).not.toContain("<img");
		expect(cleaned.left).toEqual(["remote"]);
		expect(cleaned.files).toEqual([]);
	});

	it("a picture written as data: becomes a file to upload, and leaves the markup", async () => {
		const cleaned = cleanPastedHtml(`<p>a</p><img src="${PNG_DATA}"><p>b</p>`, () => false);
		expect(cleaned.root.innerHTML).not.toContain("data:");
		expect(cleaned.left).toEqual([]);
		expect(cleaned.files).toHaveLength(1);
		const file = cleaned.files[0] as File;
		// Its kind is decided by its bytes when it is uploaded, never by the type it named.
		expect(file.type).toBe("");
		expect(inlinePictureKind(new Uint8Array(await file.arrayBuffer()))).toBe("image/png");
	});

	it("a picture of this draft stays; one of another message and a blob: are left out", () => {
		const cleaned = cleanPastedHtml(
			`<img src="cid:${ID}" alt="mine"><img src="cid:${OTHER}"><img src="blob:x/1">`,
			(id) => id === ID,
		);
		expect(cleaned.root.innerHTML).toContain(`cid:${ID}`);
		expect(cleaned.root.innerHTML).not.toContain(OTHER);
		expect(cleaned.root.innerHTML).not.toContain("blob:");
		expect(cleaned.left).toEqual(["unreadable", "remote"]);
	});

	it("srcset and every element that loads by itself are taken out", () => {
		const cleaned = cleanPastedHtml(
			`<img src="cid:${ID}" srcset="https://x.example/a.png 2x"><picture><source srcset="https://x.example/b.png"></picture><video src="https://x.example/v.mp4"></video>`,
			() => true,
		);
		expect(cleaned.root.innerHTML).not.toContain("x.example");
		expect(cleaned.root.innerHTML).not.toContain("srcset");
	});

	it("pasted markup carries no signature's mark: the mark is the app's to put", () => {
		const cleaned = cleanPastedHtml('<div data-signature=""><p>Not mine</p></div>', () => false);
		expect(cleaned.root.innerHTML).toContain("Not mine");
		expect(cleaned.root.innerHTML).not.toContain("data-signature");
	});

	it("data: that is not base64 cannot be read, and is said", () => {
		expect(fileOfDataAddress("data:image/svg+xml,<svg onload=alert(1)>")).toBeNull();
		expect(cleanPastedHtml('<img src="data:image/svg+xml,<svg/>">', () => false).left).toEqual([
			"unreadable",
		]);
	});
});

describe("the editor of a message keeps only cid: (decision 14)", () => {
	let editor: Editor | null = null;
	let support: PasteDesk;
	/** What the writing window gives the editor: here, nothing happens with it. */
	const writing: PictureSupport = { addPictures: () => {}, attach: () => {} };
	let shelf: PictureShelf;
	let added: File[][];
	let left: string[][];
	const urls: string[] = [];
	const made = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };

	beforeEach(() => {
		added = [];
		left = [];
		// jsdom has no object addresses: the shelf is given made-up ones that are never fetched.
		let count = 0;
		URL.createObjectURL = () => {
			count += 1;
			const url = `blob:podbay.test/${count}`;
			urls.push(url);
			return url;
		};
		URL.revokeObjectURL = () => {};
		shelf = new PictureShelf();
		support = {
			isOwn: (id) => id === ID,
			addPictures: (files) => {
				added.push([...files]);
			},
			leftOut: (reasons) => {
				left.push([...reasons]);
			},
		};
	});
	afterEach(() => {
		editor?.destroy();
		editor = null;
		URL.createObjectURL = made.create;
		URL.revokeObjectURL = made.revoke;
	});

	/** The editor of the writing window, holding `html`, before the window gave it its plugin. */
	const bare = (html: string) => {
		editor = new Editor({ extensions: messageExtensions(writing), content: html });
		return editor;
	};
	/** The same, once the window gave it what draws pictures and takes pastes. */
	const open = (html: string) => {
		const now = bare(html);
		now.unregisterPlugin(PICTURE_WAYS);
		now.registerPlugin(pictureWays(support, shelf));
		return now;
	};
	/** Every address the editor's own drawing holds, but ProseMirror's empty images. */
	const drawn = (now: Editor) =>
		[...now.view.dom.querySelectorAll("img:not(.ProseMirror-separator)")].map((one) =>
			one.getAttribute("src"),
		);

	it("a cid: picture stays with its text, and is drawn from the bytes the window holds", () => {
		shelf.put(ID, new Blob([PNG], { type: "image/png" }));
		const now = open(`<p>a<img src="cid:${ID}" alt="Harbour">b</p>`);
		const html = htmlOf(now);
		expect(html).toContain(`src="cid:${ID}"`);
		expect(html).toContain('alt="Harbour"');
		// What is saved holds cid: only, though the editor draws an object address.
		expect(html).not.toContain("blob:");
		expect(drawn(now)).toEqual([urls.at(-1)]);
	});

	it("the page never holds a picture's address: not before the plugin, nor when node views are emptied", () => {
		// Before the window gave the editor its plugin, a picture is drawn from the node alone.
		const before = bare(`<p>a<img src="cid:${ID}" alt="Harbour">b</p>`);
		expect(drawn(before)).toEqual([null]);
		expect(before.getHTML()).not.toMatch(/\ssrc=/);
		before.destroy();
		const now = open(`<p>a<img src="cid:${ID}" alt="Harbour">b</p>`);
		// What the editor's React component does when it leaves the page (the window closes).
		now.view.setProps({ nodeViews: {} });
		expect(drawn(now)).toEqual([null]);
		// The HTML the window keeps names the picture by src, written where nothing loads.
		expect(htmlOf(now)).toContain(`src="cid:${ID}"`);
	});

	it("a picture copied inside the text comes back as the same picture", () => {
		const now = open(`<p>a<img src="cid:${ID}" alt="Harbour">b</p>`);
		// What the editor writes when it copies: the address out of src.
		const copied = now.getHTML();
		expect(copied).toContain(`data-src="cid:${ID}"`);
		const again = cleanPaste(copied, support).innerHTML;
		expect(again).toContain(`cid:${ID}`);
		now.commands.setContent(again);
		expect(htmlOf(now)).toContain(`src="cid:${ID}"`);
	});

	it("data:, blob: and a remote picture do not stay in the text", () => {
		const html = htmlOf(
			open(
				'<p>a<img src="data:image/png;base64,AAAA">b<img src="blob:x/1">c<img src="https://example.com/t.gif">d<img data-src="https://example.com/lazy.png">e</p>',
			),
		);
		expect(html).not.toContain("<img");
		expect(html).toContain("abcde");
	});

	it("a signature's remote picture stays in the markup as the signature put it, and is never loaded", () => {
		// A draft's body can come from another member or a program, with the signature's mark.
		const now = open(
			'<p>Hi</p><div data-signature=""><p><img src="https://example.com/logo.png" alt="logo"></p></div>',
		);
		expect(htmlOf(now)).toContain('src="https://example.com/logo.png"');
		// What the editor shows has no address: the browser shows the picture's text.
		const shown = now.view.dom.querySelector("img:not(.ProseMirror-separator)");
		expect(shown).not.toBeNull();
		expect(shown?.hasAttribute("src")).toBe(false);
		expect(shown?.getAttribute("alt")).toBe("logo");
	});

	it("a picture's text is held to 250 characters of plain text", () => {
		const html = htmlOf(open(`<p><img src="cid:${ID}" alt="${"y".repeat(300)}"></p>`));
		expect(html).toContain(`alt="${"y".repeat(250)}"`);
		expect(html).not.toContain("y".repeat(251));
	});

	it("a source is read by the rule, never as written: an address with brackets and capitals is one cid:", () => {
		const html = htmlOf(open(`<p><img src="CID:<${ID.toUpperCase()}>" alt="x"></p>`));
		expect(html).toContain(`src="cid:${ID}"`);
	});

	it("pasted markup goes through the cleaning: a remote picture is said, a data: one uploaded", () => {
		const PNG_DATA = `data:image/png;base64,${btoa(String.fromCharCode(...PNG))}`;
		const pasted = cleanPaste(
			`<p>a<img src="https://example.com/t.gif">b<img src="${PNG_DATA}"><img data-src="https://example.com/c.png"></p>`,
			support,
		).innerHTML;
		expect(pasted).not.toContain("example.com");
		expect(pasted).not.toContain("data:");
		expect(left).toEqual([["remote", "remote"]]);
		expect(added).toHaveLength(1);
	});

	it("pasted markup with a script, a handler and a javascript: link reaches the editor without them", () => {
		const now = open("<p>x</p>");
		const html =
			'<p onclick="steal()">Hello <a href="javascript:alert(1)">there</a><script>alert(2)</script><svg><a xlink:href="javascript:alert(3)">x</a></svg><img src="cid:' +
			`${OTHER}" onerror="alert(4)"></p>`;
		// A paste as the browser gives it: the editor's own plugin takes it.
		const paste = new Event("paste", { bubbles: true, cancelable: true });
		Object.defineProperty(paste, "clipboardData", {
			value: { files: [], getData: (type: string) => (type === "text/html" ? html : "") },
		});
		now.view.dom.dispatchEvent(paste);
		expect(paste.defaultPrevented).toBe(true);
		const kept = htmlOf(now);
		expect(kept).toContain("Hello");
		for (const gone of ["script", "alert", "onclick", "onerror", "javascript:", "steal"]) {
			expect(kept, gone).not.toContain(gone);
		}
		// And what the cleaning gives on is a node of a document that runs and loads nothing.
		const root = cleanPaste(html, support);
		expect(root.ownerDocument).not.toBe(document);
		expect(root.innerHTML).not.toContain("script");
		expect(root.innerHTML).not.toContain("javascript:");
	});

	it("the editor of a signature keeps markup's pictures as before: no picture support there", () => {
		editor = new Editor({
			extensions: messageExtensions(),
			content: '<p><img src="https://example.com/logo.png"></p>',
		});
		expect(editor.getHTML()).toContain("https://example.com/logo.png");
	});
});

describe("the shelf of bytes", () => {
	it("cidOf reads a cid: source as the content id, and nothing else", () => {
		expect(cidOf(`cid:<${ID.toUpperCase()}>`)).toBe(ID);
		expect(cidOf("https://example.com/a.png")).toBeNull();
		expect(cidOf("cid:")).toBeNull();
	});
});
