// @vitest-environment jsdom
// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: a message begun before the person's choices were read from their account still starts
 * in their text style (ADR-0043). The choices come from the Worker after the page loads; a
 * message begun before then begins in this browser's copy, or the defaults, and takes the
 * person's style when the choices arrive, unless something was written in it. A draft keeps the
 * style it began in (decision 9). The mailbox's signature can arrive late too (ADR-0022), before
 * or after the choices, and the message ends with both.
 *
 * The compose form runs here as the app runs it, with the shell's store of choices handed in and
 * the requests it would make stood in for: the mailbox's answer is given by the test, when the
 * test says. That the store knows when the choices were read is `test/unit/choices-sync.test.ts`.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import type { DisplayStore } from "../../modules/mail/app/host.ts";
import type { Email } from "../../modules/mail/app/types/index";

/** The mailbox as its query gives it: `undefined` until the test lets the answer arrive. */
const mailbox = vi.hoisted(() => {
	let data: unknown;
	const listeners = new Set<() => void>();
	return {
		get: () => data,
		set(next: unknown) {
			data = next;
			for (const listener of listeners) listener();
		},
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
});

vi.mock("@cloudflare/kumo", () => ({ useKumoToastManager: () => ({ add: () => {} }) }));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ navigate: async () => {} }) }));
vi.mock("../../modules/mail/app/queries/mailboxes", async () => {
	const { useSyncExternalStore } = await import("react");
	return {
		useMailbox: () => ({ data: useSyncExternalStore(mailbox.subscribe, mailbox.get) }),
	};
});
vi.mock("../../modules/mail/app/queries/emails", () => {
	const mutation = { mutateAsync: async () => ({}) };
	return {
		useSaveDraft: () => mutation,
		useDeleteEmail: () => mutation,
		useInvalidateEmailData: () => () => {},
	};
});
vi.mock("../../modules/mail/app/hooks/useKnownAddresses", () => ({
	useKnownAddresses: () => ({}),
}));
vi.mock("../../modules/mail/app/hooks/useSending", () => ({ useSending: () => ({}) }));
vi.mock("../../modules/mail/app/hooks/useDraftFiles", () => {
	const files = {
		files: [],
		pictures: [],
		leftBehind: [],
		uploading: false,
		reset: () => {},
		carryFrom: () => {},
	};
	return { useDraftFiles: () => files };
});

const STYLE = { textFont: "serif", textSize: "large", textColour: "blue" } as const;
const BLOCK_OPEN = '<div data-text-style="" style="';
const SIGNATURE = "<p>Kind regards, the desk</p>";

/** The shell's store of choices: this browser's copy, the defaults here, until the account's. */
const display = create(() => ({
	textFont: "default",
	textSize: "default",
	textColour: "default",
	conversationView: true,
	choicesRead: false,
}));

type Form = { body: string; setBody: (body: string) => void; touch: () => void };
let form: Form;
let useUIStore: typeof import("../../modules/mail/app/hooks/useUIStore").useUIStore;
let root: Root | null = null;

/** The choices arrive from the account: the person's style, read. */
async function choicesArrive() {
	await act(async () => display.setState({ ...STYLE, choicesRead: true }));
}

/** The mailbox's settings arrive, with a signature for new messages. */
async function settingsArrive() {
	await act(async () =>
		mailbox.set({
			id: "box",
			email: "desk@example.com",
			name: "Desk",
			settings: {
				signatures: [{ id: "sig", name: "Desk", html: SIGNATURE }],
				signatureFor: { new: "sig", answer: null },
			},
		}),
	);
}

type ComposeModule = typeof import("../../modules/mail/app/hooks/useComposeForm");
let useComposeForm: ComposeModule["useComposeForm"];

/** The compose window, as far as the test reads it: the form it holds. */
function Window() {
	form = useComposeForm("box", "inbox") as unknown as Form;
	return null;
}

/** The shell's account menu, which no test here draws. */
const NoMenu = () => null;

/** A compose window opens on `options`. */
async function open(options: { mode: "new"; draftEmail?: Email }) {
	useUIStore.setState({ composeOptions: options, isComposing: true });
	root = createRoot(document.createElement("div"));
	await act(async () => root?.render(createElement(Window)));
}

beforeAll(async () => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {} }));
	window.matchMedia = globalThis.matchMedia;
	const { hostMail } = await import("../../modules/mail/app/host.ts");
	hostMail({
		display: display as unknown as DisplayStore,
		useMe: () => ({ data: null }),
		meKey: ["me"],
		readStorageLimit: async () => ({}) as never,
		useFreshProof: () => (action) => action(),
		AccountMenu: NoMenu,
		changeText: () => "",
	});
	({ useUIStore } = await import("../../modules/mail/app/hooks/useUIStore"));
	// The compose form's module, loaded once the mocks above are in place.
	const composeForm: string = "../../modules/mail/app/hooks/useComposeForm.ts";
	({ useComposeForm } = (await import(/* @vite-ignore */ composeForm)) as ComposeModule);
});

beforeEach(() => {
	display.setState({
		textFont: "default",
		textSize: "default",
		textColour: "default",
		choicesRead: false,
	});
	mailbox.set({ id: "box", email: "desk@example.com", name: "Desk", settings: {} });
});

afterEach(async () => {
	await act(async () => root?.unmount());
	root = null;
});

describe("a message begun before the person's choices were read", () => {
	it("begins in this browser's copy and takes the person's style when the choices arrive", async () => {
		await open({ mode: "new" });
		expect(form.body).not.toContain("data-text-style");
		await choicesArrive();
		expect(form.body).toBe(
			`${BLOCK_OPEN}font-family: Georgia, &quot;Times New Roman&quot;, serif; font-size: 18px; color: #1565c0"><p></p></div>`,
		);
	});

	it("stays as written when something was written before the choices arrived", async () => {
		await open({ mode: "new" });
		await act(async () => {
			form.setBody("<p>Typed already</p>");
			form.touch();
		});
		await choicesArrive();
		expect(form.body).toBe("<p>Typed already</p>");
	});

	it("is not touched when the choices it began in were already the account's", async () => {
		display.setState({ ...STYLE, choicesRead: true });
		await open({ mode: "new" });
		const began = form.body;
		expect(began).toContain(BLOCK_OPEN);
		await act(async () => display.setState({ textColour: "red" }));
		// A change of the style made since applies to the next message, not to this one.
		expect(form.body).toBe(began);
	});

	it("leaves a draft in the style it began in, whatever arrives", async () => {
		const draft = {
			id: "draft-1",
			thread_id: "t",
			folder_id: "draft",
			subject: "Kept",
			sender: "desk@example.com",
			recipient: "",
			date: "2026-11-30T10:00:00.000Z",
			read: true,
			starred: false,
			body: "<p>Old words</p>",
			attachments: [],
		} satisfies Email;
		await open({ mode: "new", draftEmail: draft });
		await choicesArrive();
		expect(form.body).toBe("<p>Old words</p>");
	});
});

describe("a message whose signature arrives late too", () => {
	const ends = (body: string) => {
		const doc = new DOMParser().parseFromString(body, "text/html");
		const block = doc.body.firstElementChild;
		expect(doc.body.children).toHaveLength(1);
		expect(block?.getAttribute("style")).toContain("font-size: 18px");
		// The signature is inside the style's block.
		expect(block?.querySelector("[data-signature]")?.textContent).toBe("Kind regards, the desk");
	};

	it("ends with both when the signature comes first", async () => {
		mailbox.set(undefined);
		await open({ mode: "new" });
		await settingsArrive();
		expect(form.body).toContain("data-signature");
		await choicesArrive();
		ends(form.body);
	});

	it("ends with both when the choices come first", async () => {
		mailbox.set(undefined);
		await open({ mode: "new" });
		await choicesArrive();
		await settingsArrive();
		ends(form.body);
	});

	it("ends with both when they come at once", async () => {
		mailbox.set(undefined);
		await open({ mode: "new" });
		await act(async () => {
			display.setState({ ...STYLE, choicesRead: true });
			mailbox.set({
				id: "box",
				email: "desk@example.com",
				name: "Desk",
				settings: {
					signatures: [{ id: "sig", name: "Desk", html: SIGNATURE }],
					signatureFor: { new: "sig", answer: null },
				},
			});
		});
		ends(form.body);
	});
});
