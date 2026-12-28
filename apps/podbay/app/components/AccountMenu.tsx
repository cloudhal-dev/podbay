// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, DropdownMenu } from "@cloudflare/kumo";
import {
	EnvelopeSimpleIcon,
	GearSixIcon,
	ShieldCheckIcon,
	SignOutIcon,
	UserIcon,
} from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import Avatar from "~/components/Avatar";
import { useSignOut } from "~/hooks/useSignOut";
import { t } from "~/i18n";
import { isHeld, useMe } from "~/lib/session";

/** How many mailboxes the menu names; the rest are one press further. */
const MAILBOXES_SHOWN = 5;

/**
 * The person's own menu, the same in every top bar: who is signed in, their account, their
 * mailboxes, the administration area for who manages the instance, and signing out. It takes
 * nothing from the bar it stands in. Someone the Worker holds until they set up the authenticator
 * app (ADR-0041, decision 14) is offered signing out alone.
 */
export default function AccountMenu() {
	const { data: me } = useMe();
	const signOut = useSignOut();
	if (!me) return null;
	if (isHeld(me)) return <Button onClick={signOut}>{t("Sign out")}</Button>;
	return (
		<DropdownMenu>
			<DropdownMenu.Trigger
				render={
					<Button
						variant="ghost"
						shape="circle"
						icon={<Avatar name={me.user.name} />}
						aria-label={t("Your account")}
						title={t("Your account")}
					/>
				}
			/>
			<DropdownMenu.Content align="end" className="w-72 max-w-[calc(100vw-1rem)]">
				<DropdownMenu.Group>
					<DropdownMenu.Label className="flex items-center gap-3 pb-2 !pl-2 font-normal">
						<Avatar name={me.user.name} />
						<span className="min-w-0">
							<span className="block truncate text-sm font-semibold text-kumo-default">
								{me.user.name}
							</span>
							<span className="block truncate text-xs text-kumo-subtle">{me.user.email}</span>
						</span>
					</DropdownMenu.Label>
					<DropdownMenu.LinkItem closeOnClick icon={UserIcon} render={<Link to="/account" />}>
						{t("Manage your account")}
					</DropdownMenu.LinkItem>
					<DropdownMenu.LinkItem
						closeOnClick
						icon={ShieldCheckIcon}
						render={<Link to="/account/security" />}
					>
						{t("Sign-in and security")}
					</DropdownMenu.LinkItem>
				</DropdownMenu.Group>
				{me.mailboxes.length > 0 && (
					<>
						<DropdownMenu.Separator />
						<DropdownMenu.Group>
							<DropdownMenu.Label className="text-xs text-kumo-subtle">
								{t("Mailboxes")}
							</DropdownMenu.Label>
							{me.mailboxes.slice(0, MAILBOXES_SHOWN).map(({ address }) => (
								<DropdownMenu.LinkItem
									key={address}
									closeOnClick
									icon={EnvelopeSimpleIcon}
									render={<Link to="/mailbox/$mailboxId" params={{ mailboxId: address }} />}
								>
									<span className="truncate">{address}</span>
								</DropdownMenu.LinkItem>
							))}
							<DropdownMenu.LinkItem closeOnClick inset render={<Link to="/" />}>
								{t("All mailboxes")}
							</DropdownMenu.LinkItem>
						</DropdownMenu.Group>
					</>
				)}
				<DropdownMenu.Separator />
				{me.role !== "member" && (
					<DropdownMenu.LinkItem closeOnClick icon={GearSixIcon} render={<Link to="/admin" />}>
						{t("Administration")}
					</DropdownMenu.LinkItem>
				)}
				<DropdownMenu.Item icon={SignOutIcon} onClick={() => void signOut()}>
					{t("Sign out")}
				</DropdownMenu.Item>
			</DropdownMenu.Content>
		</DropdownMenu>
	);
}
