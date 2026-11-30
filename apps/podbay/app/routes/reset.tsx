// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Input } from "@cloudflare/kumo";
import { refusalWords } from "@podbay/client/requests";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { t } from "~/i18n";
import { askForReset, chooseNewPassword, resetWorks, sessionChanged } from "~/lib/session";

const MIN_PASSWORD_LENGTH = 12;
const PAGE = "min-h-screen bg-kumo-recessed flex items-center justify-center p-4";
const CARD = "w-full max-w-sm rounded-xl border border-kumo-line bg-kumo-base p-6 space-y-4";

/**
 * The token of a link mailed to a recovery address (ADR-0042, decision 10): it is in the
 * fragment, which no browser sends to a server, and it is taken out of the address at once, so
 * it is in no history entry and no request line. It lives in this page's state only.
 */
function readToken(): string {
	return typeof window === "undefined" ? "" : window.location.hash.replace(/^#/, "");
}

/** Asking for a link: the answer is the same whatever the address. */
function Ask() {
	const [email, setEmail] = useState("");
	const [busy, setBusy] = useState(false);
	const [asked, setAsked] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function submit(event: FormEvent) {
		event.preventDefault();
		setBusy(true);
		setError(null);
		try {
			await askForReset(email.trim());
			setAsked(true);
		} catch (caught) {
			setError(refusalWords(caught, t("The link could not be asked for. Try again.")));
		} finally {
			setBusy(false);
		}
	}

	if (asked) {
		return (
			<div className={CARD}>
				<h1 className="text-xl font-bold text-kumo-default">{t("Look in your other mailbox")}</h1>
				<p className="text-sm text-kumo-subtle">
					{t(
						"If that address signs in to an account here, and the account has a proved recovery address, a link to choose a new password is on its way there. It works once, for 30 minutes.",
					)}
				</p>
				<p className="text-sm text-kumo-subtle">
					{t(
						"Nothing comes? Ask an owner or an administrator of this instance for a recovery link.",
					)}
				</p>
				<Link to="/sign-in" className="text-sm underline text-kumo-default">
					{t("Go to sign in")}
				</Link>
			</div>
		);
	}
	return (
		<form onSubmit={submit} className={CARD}>
			<div>
				<h1 className="text-xl font-bold text-kumo-default">{t("Forgot your password?")}</h1>
				<p className="text-sm text-kumo-subtle mt-1">
					{t(
						"Give the address you sign in with. A link to choose a new password is mailed to the recovery address of the account, if it has one.",
					)}
				</p>
			</div>
			<Input
				label={t("Email")}
				className="w-full"
				id="reset-email"
				type="email"
				autoComplete="username"
				value={email}
				onChange={(e) => setEmail(e.target.value)}
				required
			/>
			{error && (
				<p role="alert" className="text-sm text-kumo-danger">
					{error}
				</p>
			)}
			<Button type="submit" variant="primary" loading={busy} className="w-full justify-center">
				{t("Mail me a link")}
			</Button>
			<Link to="/sign-in" className="block text-sm underline text-kumo-default">
				{t("Go to sign in")}
			</Link>
		</form>
	);
}

/** Choosing a new password with a link that was mailed. */
function Choose({ token, onAskAgain }: { token: string; onAskAgain: () => void }) {
	const queryClient = useQueryClient();
	const [works, setWorks] = useState<boolean | null>(null);
	const [password, setPassword] = useState("");
	const [again, setAgain] = useState("");
	const [busy, setBusy] = useState(false);
	const [done, setDone] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let current = true;
		resetWorks(token).then(
			(answer) => current && setWorks(answer),
			() => current && setWorks(false),
		);
		return () => {
			current = false;
		};
	}, [token]);

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (password !== again) {
			setError(t("The two passwords are not the same."));
			return;
		}
		setBusy(true);
		setError(null);
		try {
			await chooseNewPassword(token, password);
			// Every session of the account ended, this browser's too if it had one.
			await sessionChanged(queryClient);
			setPassword("");
			setAgain("");
			setDone(true);
		} catch (caught) {
			setError(refusalWords(caught, t("The password could not be set.")));
		} finally {
			setBusy(false);
		}
	}

	if (works === null) return null;
	if (done) {
		return (
			<div className={CARD}>
				<h1 className="text-xl font-bold text-kumo-default">{t("Your password is set")}</h1>
				<p className="text-sm text-kumo-subtle">
					{t(
						"Every browser was signed out. Sign in with the new password; your authenticator app, passkeys and keys are as they were.",
					)}
				</p>
				<Link to="/sign-in" className="text-sm underline text-kumo-default">
					{t("Go to sign in")}
				</Link>
			</div>
		);
	}
	if (!works) {
		return (
			<div className={CARD}>
				<h1 className="text-xl font-bold text-kumo-default">
					{t("This link is not valid any more")}
				</h1>
				<p className="text-sm text-kumo-subtle">
					{t(
						"A link to choose a new password works once, for 30 minutes, and a newer one replaces it. Ask for a new one.",
					)}
				</p>
				<Button variant="secondary" onClick={onAskAgain}>
					{t("Ask for a new link")}
				</Button>
			</div>
		);
	}
	return (
		<form onSubmit={submit} className={CARD}>
			<div>
				<h1 className="text-xl font-bold text-kumo-default">{t("Choose a new password")}</h1>
				<p className="text-sm text-kumo-subtle mt-1">
					{t(
						"This signs you out everywhere. Your authenticator app, passkeys and keys stay: with the app on, signing in still asks for its code.",
					)}
				</p>
			</div>
			<div>
				<Input
					label={t("New password")}
					className="w-full"
					id="reset-password"
					type="password"
					autoComplete="new-password"
					minLength={MIN_PASSWORD_LENGTH}
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					required
				/>
				<p className="text-xs text-kumo-subtle mt-1">
					{t("At least {count} characters.", { count: MIN_PASSWORD_LENGTH })}
				</p>
			</div>
			<Input
				label={t("The same password again")}
				className="w-full"
				id="reset-password-again"
				type="password"
				autoComplete="new-password"
				value={again}
				onChange={(e) => setAgain(e.target.value)}
				required
			/>
			{error && (
				<p role="alert" className="text-sm text-kumo-danger">
					{error}
				</p>
			)}
			<Button type="submit" variant="primary" loading={busy} className="w-full justify-center">
				{t("Set the password")}
			</Button>
		</form>
	);
}

/** Where "Forgot your password?" leads, and where a link mailed to a recovery address lands. */
export default function ResetRoute() {
	// The link's token, and how many times a link was opened in this tab: opening the same link
	// again must check it again, so each opening is a form of its own (`key`).
	const [link, setLink] = useState(() => ({ token: readToken(), opened: 0 }));
	// Taken out of the address as soon as it is read: no history entry keeps it. A link opened
	// again in this tab changes only the fragment, so the page loads nothing: it is read here.
	useEffect(() => {
		const take = (again: boolean) => {
			const token = readToken();
			if (token === "") return;
			if (again) setLink((before) => ({ token, opened: before.opened + 1 }));
			window.history.replaceState(null, "", window.location.pathname);
		};
		take(false);
		const opened = () => take(true);
		// A fragment navigation fires both; the second finds the fragment already taken out.
		window.addEventListener("hashchange", opened);
		window.addEventListener("popstate", opened);
		return () => {
			window.removeEventListener("hashchange", opened);
			window.removeEventListener("popstate", opened);
		};
	}, []);
	return (
		<div className={PAGE}>
			{link.token === "" ? (
				<Ask />
			) : (
				<Choose
					key={link.opened}
					token={link.token}
					onAskAgain={() => setLink((before) => ({ token: "", opened: before.opened + 1 }))}
				/>
			)}
		</div>
	);
}
