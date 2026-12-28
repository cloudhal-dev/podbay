// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { rich } from "@podbay/i18n/rich";
import { Link } from "@tanstack/react-router";
import { dateLanguage, t } from "~/i18n";
import { useMe } from "~/lib/session";

/**
 * Said to an owner or administrator in their grace (ADR-0041, decision 14): the Worker gives the
 * date; after it, only setting up the app is open to them.
 */
export default function GraceNotice() {
	const { data: me } = useMe();
	if (!me?.security.graceUntil) return null;
	return (
		<p role="status" className="m-0 rounded-md bg-kumo-tint px-3 py-2 text-sm text-kumo-strong">
			{rich(
				"Owners and administrators must have an authenticator app. Set one up before {date}; after that day you can do nothing else until you have. {link}",
				{
					date: new Date(me.security.graceUntil).toLocaleDateString(dateLanguage(), {
						dateStyle: "long",
					}),
					link: (
						<Link to="/account/security" search={{ open: "app" }} className="underline">
							{t("Set it up now")}
						</Link>
					),
				},
			)}
		</p>
	);
}
