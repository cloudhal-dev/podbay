// @vitest-environment jsdom
// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * An answer takes no name from the message it answers (ADR-0024, decision 7; boundary B1). A
 * reply and a reply to all start with the stored sender, recipients and Cc, which a stranger
 * wrote; the address field ends what it was given as chips and reads no name from it, whether
 * it ends them by itself, at a comma the person types after them or at Enter. Only a name the
 * person types, or one they take from the completion, is a name.
 */
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Email } from "../../modules/mail/app/types/index";

const DESK = "desk@example.com";
const original: Email = {
	id: "mail-1",
	thread_id: "thread-1",
	folder_id: "inbox",
	subject: "Hello",
	sender: "Planted <x@evil.test>",
	recipient: `${DESK}, Other Planted <o@evil.test>`,
	cc: "Copied Planted <c@evil.test>",
	date: "2026-11-30T10:00:00.000Z",
	read: true,
	starred: false,
	body: "<p>Hi</p>",
};

type Fields = { to: string; cc: string; bcc: string };
let buildInitialComposeFields: (
	options: { mode: "reply" | "reply-all" | "forward" | "new"; originalEmail?: Email | null },
	mailboxEmail: string | undefined,
	blocks: { new: string; answer: string },
) => Fields;
let AddressField: typeof import("../../modules/mail/app/components/AddressField").default;

let root: Root | null = null;
let host: HTMLElement;
/** Every name the field gave, and the last value it made. */
let named: [string, string | null][] = [];
let latest = "";

/** Gives the field a value from outside, as the compose form does when a message begins. */
let give: (value: string) => void = () => {};

function Field({ start }: { start: string }) {
	const [value, setValue] = useState(start);
	give = setValue;
	const [names, setNames] = useState<Record<string, string>>({});
	return createElement(AddressField, {
		id: "field",
		value,
		onChange: (next: string) => {
			latest = next;
			setValue(next);
		},
		names,
		onName: (address: string, name: string | null) => {
			named.push([address, name]);
			setNames((before) => (name === null ? before : { ...before, [address]: name }));
		},
		known: {
			written: async () => [],
			loaded: () => [],
			forget: async () => {},
			forgotten: new Set<string>(),
		},
		className: "",
	});
}

async function show(start: string) {
	root = createRoot(host);
	await act(async () => root?.render(createElement(Field, { start })));
	return host.querySelector("input") as HTMLInputElement;
}

/** The person puts this text in the field, as typing or pasting does. */
async function put(input: HTMLInputElement, text: string) {
	const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
	await act(async () => {
		setter?.call(input, text);
		input.dispatchEvent(new Event("input", { bubbles: true }));
	});
}

beforeAll(async () => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {} }));
	window.matchMedia = globalThis.matchMedia;
	// The compose form's own function, loaded when the test runs: its module reaches the whole of
	// the app (queries, routing), which is no part of the tests' type project.
	const composeForm: string = "../../modules/mail/app/hooks/useComposeForm.ts";
	({ buildInitialComposeFields } = (await import(/* @vite-ignore */ composeForm)) as {
		buildInitialComposeFields: typeof buildInitialComposeFields;
	});
	AddressField = (await import("../../modules/mail/app/components/AddressField")).default;
});

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	named = [];
	latest = "";
});

afterEach(async () => {
	await act(async () => root?.unmount());
	root = null;
	host.remove();
});

const answer = (mode: "reply" | "reply-all") =>
	buildInitialComposeFields({ mode, originalEmail: original }, DESK, { new: "", answer: "" });

describe("an answer to a message whose stored addresses carry names", () => {
	it("starts with the stored text, so a name there is what a stranger wrote", () => {
		expect(answer("reply").to).toBe("Planted <x@evil.test>");
		expect(answer("reply-all").to).toBe("Planted <x@evil.test>, Other Planted <o@evil.test>");
		expect(answer("reply-all").cc).toBe("Copied Planted <c@evil.test>");
	});

	for (const mode of ["reply", "reply-all"] as const) {
		it(`a ${mode} gives none of them a name when the field ends them by itself`, async () => {
			const fields = answer(mode);
			for (const start of [fields.to, fields.cc]) {
				if (start === "") continue;
				await show(start);
				await act(async () => root?.unmount());
				root = null;
			}
			expect(named).toEqual([]);
		});
	}

	/** The field has the focus when it is given the stored text, which then stays in hand. */
	async function givenInHand(text: string) {
		const input = await show("");
		await act(async () => input.focus());
		await act(async () => give(text));
		expect(input.value).toBe(text);
		return input;
	}

	it("gives none a name when the person types a comma after it, or presses Enter", async () => {
		const input = await givenInHand(answer("reply").to);
		await put(input, `${input.value},`);
		expect(latest).toBe("Planted <x@evil.test>, ");
		await act(async () => root?.unmount());

		const again = await givenInHand(answer("reply").to);
		await act(async () => {
			again.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		});
		expect(latest).toBe("Planted <x@evil.test>, ");
		expect(named).toEqual([]);
	});

	it("takes a name the person types, also beside what was given once it is a chip", async () => {
		const input = await givenInHand(answer("reply").to);
		await put(input, `${input.value},`);
		await put(input, "Jane Doe <jane@example.test>,");
		expect(named).toEqual([["jane@example.test", "Jane Doe"]]);
	});
});
