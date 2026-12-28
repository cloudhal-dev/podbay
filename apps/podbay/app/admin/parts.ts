// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import {
	EnvelopeOpenIcon,
	EnvelopeSimpleIcon,
	GearSixIcon,
	type Icon,
	ListMagnifyingGlassIcon,
	SquaresFourIcon,
	UsersIcon,
} from "@phosphor-icons/react";
import { m } from "~/i18n";

interface AdminPart {
	to: string;
	label: string;
	icon: Icon;
}

/**
 * The parts of the administration area, in the groups of its rail (#127); the quick search goes
 * to them too. A part that is built joins its group here, with its route in `./routes.ts`: one
 * line each. The groups leave room for the parts to come (domains, say).
 */
export const ADMIN_GROUPS: readonly { label?: string; parts: readonly AdminPart[] }[] = [
	{ parts: [{ to: "/admin", label: m("Overview"), icon: SquaresFourIcon }] },
	{
		label: m("Directory"),
		parts: [
			{ to: "/admin/people", label: m("People"), icon: UsersIcon },
			{ to: "/admin/invitations", label: m("Invitations"), icon: EnvelopeOpenIcon },
			{ to: "/admin/mailboxes", label: m("Mailboxes"), icon: EnvelopeSimpleIcon },
		],
	},
	{
		label: m("Security"),
		parts: [{ to: "/admin/audit", label: m("Audit log"), icon: ListMagnifyingGlassIcon }],
	},
	{
		label: m("Instance"),
		parts: [{ to: "/admin/settings", label: m("Settings"), icon: GearSixIcon }],
	},
];
