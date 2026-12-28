// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What mail's app side takes from the shell it runs in (ADR-0018, decision 2: a module never
 * imports the shell). The shell hands these parts in once, before it draws anything
 * (`hostMail`, in `apps/podbay/app/router.tsx`), as it hands the guard mail's parts on the Worker's side.
 * Every part is the shell's own and stays there: the person's choices and their store, who is
 * signed in, their account menu, fresh proof and the words of a change of members.
 * Mail's code reads them through the functions below, never through the shell's files.
 */
import type { PersonChoices } from "@podbay/contract/choices";
import type { StorageLimitSetting } from "@podbay/contract/storage-limit";
import type { QueryKey } from "@tanstack/react-query";
import { type ComponentType, createElement, type ReactElement } from "react";
import type { MailChoices } from "../shared/index";
import type { MemberChange } from "./types";

/** A person's choices as mail reads and changes them: the store the shell keeps (ADR-0012). */
export type MailDisplay = MailChoices &
	PersonChoices & {
		/**
		 * Whether the person's choices were read from their account since the page loaded. Until
		 * then what is here is this browser's copy or the defaults, and may change when they come.
		 */
		choicesRead: boolean;
		choose: (change: Partial<MailChoices & PersonChoices>) => void;
		setDensity: (density: MailChoices["density"]) => void;
		setReadingPane: (readingPane: MailChoices["readingPane"]) => void;
		setOrder: (order: MailChoices["order"]) => void;
	};

/** The store of the choices: a hook, with or without a part chosen, and its state now. */
export interface DisplayStore {
	(): MailDisplay;
	<T>(select: (state: MailDisplay) => T): T;
	getState: () => MailDisplay;
}

/** What mail needs to know of the person signed in. */
export interface Signed {
	readonly user: { readonly id: string; readonly email: string };
}

export interface MailHost {
	/** The person's choices: their store, kept by the shell with the account. */
	readonly display: DisplayStore;
	/** The person signed in, as the shell asks for them; `null` when nobody is. */
	readonly useMe: () => { readonly data: Signed | null | undefined };
	/** The key the shell keeps the person under, to ask again after a change of mailboxes. */
	readonly meKey: QueryKey;
	/** The instance's setting of a mailbox's size (ADR-0027). */
	readonly readStorageLimit: () => Promise<StorageLimitSetting>;
	/** Runs a change, asking for fresh proof when the Worker wants it (the shell's dialog). */
	readonly useFreshProof: () => <T>(action: () => Promise<T>) => Promise<T>;
	/** The person's own menu, for mail's top bar: who they are, their account, signing out. */
	readonly AccountMenu: ComponentType;
	/** The words of a change of a mailbox's members, as the shell's record says it. */
	readonly changeText: (change: MemberChange) => string;
}

let given: MailHost | null = null;

/** The shell hands mail its parts, once, before anything of mail is drawn. */
export function hostMail(host: MailHost): void {
	given = host;
}

function host(): MailHost {
	if (given === null)
		throw new Error("Mail's app side was used before the shell handed it its parts.");
	return given;
}

export function useMe(): { readonly data: Signed | null | undefined } {
	return host().useMe();
}

/** The keys of the shell's session, as mail asks for them again. */
export const sessionKeys = {
	get me(): QueryKey {
		return host().meKey;
	},
};

export function readStorageLimit(): Promise<StorageLimitSetting> {
	return host().readStorageLimit();
}

export function useFreshProof(): <T>(action: () => Promise<T>) => Promise<T> {
	return host().useFreshProof();
}

/** The shell's account menu, where mail's top bar has room for it. */
export function AccountMenu(): ReactElement {
	return createElement(host().AccountMenu);
}

export function changeText(change: MemberChange): string {
	return host().changeText(change);
}

/** The store of the person's choices: `useDisplay(select)` in a screen, `getState()` elsewhere. */
export const useDisplay: DisplayStore = Object.assign(
	<T>(select?: (state: MailDisplay) => T) =>
		select === undefined ? host().display() : host().display(select),
	{ getState: () => host().display.getState() },
) as DisplayStore;
