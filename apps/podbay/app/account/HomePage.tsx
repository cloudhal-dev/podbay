// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge } from "@cloudflare/kumo";
import { CheckCircleIcon, DevicesIcon, UserIcon, WarningIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import Avatar from "~/components/Avatar";
import Breakable from "~/components/Breakable";
import GraceNotice from "~/components/GraceNotice";
import { Section } from "~/components/security/parts";
import { plural, t } from "~/i18n";
import { type Me, type Recovery, useMe } from "~/lib/session";
import MailboxList from "./MailboxList";
import { INSTANCE_ROLE, LinkRow, LinkRows, useAccountTitle } from "./parts";

/** How many mailboxes the first page names; the rest have a page of their own. */
const MAILBOXES_SHOWN = 5;

interface Standing {
	/** The line of the security page it leads to. */
	open: string;
	name: string;
	good: boolean;
	detail: string;
}

function recoveryDetail(recovery: Recovery): string {
	if (recovery.address === null)
		return t("Missing. With one, you can choose a new password by yourself if you forget it.");
	if (recovery.unreachable) return t("{address} refuses mail.", { address: recovery.address });
	return recovery.proven
		? recovery.address
		: t("{address} is not proved yet.", { address: recovery.address });
}

/** What protects the account and what is missing, as the Worker says it. */
function standing(me: Me): Standing[] {
	const { authenticatorApp, passkeys } = me.security;
	return [
		{
			open: "app",
			name: t("Authenticator app"),
			good: authenticatorApp,
			detail: authenticatorApp
				? t("After your password you type a code from your phone.")
				: t("Missing. Your password alone opens your account."),
		},
		{
			open: "passkeys",
			name: t("Passkeys"),
			good: passkeys > 0,
			detail:
				passkeys > 0
					? plural(passkeys, "{count} passkey", "{count} passkeys")
					: t("Missing. With one, you sign in with your fingerprint, face or PIN."),
		},
		// Offered only when the instance can mail one (ADR-0042, question 4).
		...(me.recovery
			? [
					{
						open: "recovery",
						name: t("Recovery address"),
						good: me.recovery.proven && !me.recovery.unreachable,
						detail: recoveryDetail(me.recovery),
					},
				]
			: []),
	];
}

/** The first page of the account: who the person is, how safe it is, and what they can open. */
export default function HomePage() {
	const { data: me } = useMe();
	useAccountTitle();
	if (!me) return null;
	const lines = standing(me);
	const missing = lines.filter((line) => !line.good).length;
	const more = me.mailboxes.length > MAILBOXES_SHOWN;
	return (
		<>
			<div className="flex flex-col items-center gap-3 py-2 text-center">
				<Avatar name={me.user.name} large />
				<div>
					<h1 className="m-0 text-2xl font-semibold text-kumo-default wrap-anywhere">
						{me.user.name}
					</h1>
					<p className="m-0 mt-1 text-sm text-kumo-subtle wrap-anywhere">
						<Breakable text={me.user.email} />
					</p>
				</div>
				<Badge variant="outline">{t(INSTANCE_ROLE[me.role])}</Badge>
			</div>
			<GraceNotice />
			<Section
				title={t("Security")}
				about={
					missing === 0
						? t("Everything offered here is on.")
						: plural(missing, "{count} thing is missing.", "{count} things are missing.")
				}
			>
				<LinkRows>
					{lines.map((line) => (
						<LinkRow
							key={line.open}
							icon={
								line.good ? (
									<CheckCircleIcon size={20} weight="fill" className="shrink-0 text-kumo-success" />
								) : (
									<WarningIcon size={20} weight="fill" className="shrink-0 text-kumo-warning" />
								)
							}
							name={line.name}
							detail={line.detail}
							link={{ to: "/account/security", search: { open: line.open } }}
						/>
					))}
				</LinkRows>
			</Section>
			<Section title={t("Mailboxes")} about={t("The mail you can open.")}>
				<MailboxList mailboxes={me.mailboxes.slice(0, MAILBOXES_SHOWN)} />
				{more && (
					<Link to="/account/mailboxes" className="block pt-5 text-sm text-kumo-default underline">
						{t("All mailboxes")}
					</Link>
				)}
			</Section>
			<Section title={t("You and your browsers")} about={t("What else belongs to your account.")}>
				<LinkRows>
					<LinkRow
						icon={<UserIcon size={20} className="shrink-0 text-kumo-subtle" />}
						name={t("Personal info")}
						detail={t("Your name, and the language and look of the app.")}
						link={{ to: "/account/personal" }}
					/>
					<LinkRow
						icon={<DevicesIcon size={20} className="shrink-0 text-kumo-subtle" />}
						name={t("Devices")}
						detail={t("Where you are signed in, and signing out from afar.")}
						link={{ to: "/account/devices" }}
					/>
				</LinkRows>
			</Section>
		</>
	);
}
