// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge, Button } from "@cloudflare/kumo";
import {
	CaretDownIcon,
	EnvelopeSimpleIcon,
	type Icon,
	KeyIcon,
	ListNumbersIcon,
	PasswordIcon,
	ShieldCheckIcon,
} from "@phosphor-icons/react";
import { useSearch } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import AuthenticatorApp from "~/components/security/AuthenticatorApp";
import Passkeys from "~/components/security/Passkeys";
import Password from "~/components/security/Password";
import RecoveryAddress from "~/components/security/RecoveryAddress";
import RecoveryCodes from "~/components/security/RecoveryCodes";
import { plural, t } from "~/i18n";
import { isHeld, type Recovery, useMe } from "~/lib/session";
import { Head } from "./parts";

/**
 * One way to sign in or to come back: its name and where it stands on a line, and under it, once
 * the line is pressed, what changes it. What was opened stays in place while the line is closed,
 * so codes shown once and a setup half done are not lost to a press.
 */
function Line({
	id,
	icon: Picture,
	title,
	detail,
	state,
	about,
	always = false,
	children,
}: {
	/** What `?open=` names to have the line open from the start. */
	id: string;
	icon: Icon;
	title: string;
	detail: ReactNode;
	state?: ReactNode;
	about: string;
	/** Open, and not to be closed. */
	always?: boolean;
	children: ReactNode;
}) {
	const asked = useSearch({ strict: false }) as { open?: string };
	const [pressed, setPressed] = useState(always || asked.open === id);
	const [seen, setSeen] = useState(pressed);
	const open = always || pressed;
	const own = useId();
	return (
		<section aria-labelledby={`${own}-title`}>
			<div className="relative flex items-center gap-4 px-5 py-4 transition-colors hover:bg-kumo-tint">
				<Picture size={20} className="shrink-0 text-kumo-subtle" />
				<div className="min-w-0 flex-1">
					<h2 id={`${own}-title`} className="m-0 text-sm font-medium text-kumo-default">
						{title}
					</h2>
					<p id={`${own}-detail`} className="m-0 mt-0.5 text-sm text-kumo-subtle wrap-anywhere">
						{detail}
					</p>
				</div>
				{state}
				{!always && (
					// The whole line is pressed: its one button covers it.
					<Button
						variant="ghost"
						shape="square"
						size="sm"
						icon={
							<CaretDownIcon
								className={`transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
							/>
						}
						aria-label={title}
						aria-describedby={`${own}-detail`}
						aria-expanded={open}
						aria-controls={`${own}-panel`}
						onClick={() => {
							setPressed(!open);
							setSeen(true);
						}}
						className="after:absolute after:inset-0"
					/>
				)}
			</div>
			<div id={`${own}-panel`} hidden={!open} className="px-5 pb-5 md:pl-14">
				{(seen || always) && (
					<>
						<p className="mt-0 mb-4 text-sm text-kumo-subtle">{about}</p>
						<div className="space-y-3">{children}</div>
					</>
				)}
			</div>
		</section>
	);
}

function Proved({ recovery }: { recovery: Recovery }) {
	const good = recovery.proven && !recovery.unreachable;
	return (
		<Badge variant={good ? "success" : "warning"}>{good ? t("Proved") : t("Not proved")}</Badge>
	);
}

/**
 * How a person signs in and how they come back, a line for each. The Worker holds an owner or
 * administrator without the authenticator app (ADR-0041): this page then offers that, open, and
 * nothing else (decision 14); signing out is in the bar above it.
 */
export default function SecurityPage() {
	const { data: me } = useMe();
	if (!me) return null;
	const held = isHeld(me);
	const { authenticatorApp, passkeys, required } = me.security;
	const { recovery } = me;
	return (
		<>
			<Head
				title={t("Sign-in and security")}
				about={
					held
						? me.user.email
						: t("How you sign in, and how you come back if you lose a phone or forget a password.")
				}
			/>
			{/* Each line keeps its place whether the person is held or not, so turning the app on
			    keeps the recovery codes it shows on the screen. */}
			<div className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
				{!held && (
					<Line
						id="passkeys"
						icon={KeyIcon}
						title={t("Passkeys")}
						detail={
							passkeys === 0
								? t("You have no passkeys yet.")
								: plural(passkeys, "{count} passkey", "{count} passkeys")
						}
						about={t(
							"A passkey signs you in with your device's fingerprint, face or PIN. It works only on this site, so it cannot be given away to a look-alike page, and it needs no code afterwards.",
						)}
					>
						<Passkeys />
					</Line>
				)}
				<Line
					id="app"
					icon={ShieldCheckIcon}
					title={t("Authenticator app")}
					detail={t("A code from your phone after your password.")}
					state={
						<Badge variant={authenticatorApp ? "success" : "warning"}>
							{authenticatorApp ? t("On") : t("Off")}
						</Badge>
					}
					about={t(
						"After your password, Podbay asks for a six-digit code from an app on your phone. Recovery codes are the way back in if you lose the phone.",
					)}
					always={held}
				>
					{held && (
						<p
							role="status"
							className="mt-0 rounded-md bg-kumo-tint px-3 py-2 text-sm text-kumo-strong"
						>
							{t(
								"Owners and administrators must have an authenticator app, so that a password alone never opens an account that manages others. Set it up to go on; until then nothing else is open to you.",
							)}
						</p>
					)}
					<AuthenticatorApp enabled={authenticatorApp} required={required} />
				</Line>
				{!held && authenticatorApp && (
					<Line
						id="codes"
						icon={ListNumbersIcon}
						title={t("Recovery codes")}
						detail={t("Each signs you in once, without the app.")}
						about={t(
							"They were shown when you turned the app on. If you lost them or used most of them, make new ones: the old ones stop working.",
						)}
					>
						<RecoveryCodes />
					</Line>
				)}
				{!held && (
					<Line
						id="password"
						icon={PasswordIcon}
						title={t("Password")}
						detail={t("What you type to sign in without a passkey.")}
						about={t(
							"Changing it signs you out of every other browser. Keys for programs, your authenticator app and your passkeys stay as they are.",
						)}
					>
						<Password />
					</Line>
				)}
				{/* Offered only when the instance can mail one (ADR-0042, question 4). */}
				{!held && recovery && (
					<Line
						id="recovery"
						icon={EnvelopeSimpleIcon}
						title={t("Recovery address")}
						detail={recovery.address ?? t("You have given none.")}
						state={recovery.address !== null && <Proved recovery={recovery} />}
						about={t(
							"An address outside Podbay, at another provider. If you forget your password, a link to choose a new one is mailed there. It does not replace your second step.",
						)}
					>
						<RecoveryAddress recovery={recovery} />
					</Line>
				)}
			</div>
		</>
	);
}
