// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Runs once, after the server is up: the first owner is created with the setup token, as a
 * deployer would, and gets one mailbox. The account is written to `.e2e/account.json` for the
 * tests; its password is made here and exists nowhere else.
 */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { nextAppCode, signInFor, writeShared } from "./session.ts";

const root = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));
const BASE = "http://localhost:4174";

export interface Account {
	email: string;
	password: string;
	mailbox: string;
	/** What the mailbox is named by in every path (ADR-0049). */
	mailboxId: string;
	/** The base32 secret of the owner's authenticator app (ADR-0041), made in the setup. */
	appSecret: string;
}

async function post(path: string, body: unknown, cookie = ""): Promise<Response> {
	return fetch(`${BASE}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: BASE, ...(cookie ? { cookie } : {}) },
		body: JSON.stringify(body),
	});
}

export default async function globalSetup(): Promise<void> {
	const { setupToken } = JSON.parse(readFileSync(root(".e2e/secrets.json"), "utf8")) as {
		setupToken: string;
	};
	const account: Account = {
		email: "owner@example.com",
		password: randomBytes(18).toString("base64url"),
		mailbox: "inbox@example.com",
		mailboxId: "",
		appSecret: "",
	};
	const owner = await post("/api/setup/owner", {
		token: setupToken,
		name: "Olivia Owner",
		email: account.email,
		password: account.password,
	});
	if (owner.status !== 201) throw new Error(`e2e: creating the owner answered ${owner.status}`);
	const at = Date.now();
	const held = await signInFor(BASE, account.email, account.password);
	// An owner must have the authenticator app, and until then can only set it up (ADR-0041).
	// The run's owner sets it up first, as a deployer does after the first sign-in; its secret is
	// kept with the account, for the codes the run signs in with later.
	const enabled = await post("/api/auth/two-factor/enable", { password: account.password }, held);
	if (enabled.status !== 200) throw new Error(`e2e: turning the app on answered ${enabled.status}`);
	const { totpURI } = (await enabled.json()) as { totpURI: string };
	account.appSecret = new URL(totpURI).searchParams.get("secret") ?? "";
	const ledger = root(".e2e/codes.json");
	const turnedOn = await post(
		"/api/auth/two-factor/verify-totp",
		{ code: await nextAppCode(account.appSecret, ledger) },
		held,
	);
	if (turnedOn.status !== 200) throw new Error(`e2e: the first code answered ${turnedOn.status}`);
	// Turning it on gives the session again; the run signs in once more, with a code.
	const cookie = await signInFor(BASE, account.email, account.password, () =>
		nextAppCode(account.appSecret, ledger),
	);
	const mailbox = await post(
		"/api/v1/mailboxes",
		{ email: account.mailbox, name: "Inbox" },
		cookie,
	);
	if (mailbox.status !== 201)
		throw new Error(`e2e: creating the mailbox answered ${mailbox.status}`);
	account.mailboxId = ((await mailbox.json()) as { id: string }).id;
	writeFileSync(root(".e2e/account.json"), JSON.stringify(account), { mode: 0o600 });
	// One sign-in for the whole run: the tests share this session instead of signing in each
	// time, which the sign-in rate limit would refuse. A test about signing in does it itself.
	// It is made again when it grows too old to stay fresh through a test (session.ts).
	writeShared(root(".e2e/session.json"), { cookie, at });
}
