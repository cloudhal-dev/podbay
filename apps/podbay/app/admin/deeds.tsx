// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { api, queryKeys } from "@podbay/mail/app";
import { useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import type { Person } from "~/lib/session";
import CreateMailbox from "./CreateMailbox";
import InvitePerson, { type Invited } from "./InvitePerson";
import MakeRecoveryLink from "./MakeRecoveryLink";

/**
 * What a manager does from more than one place of the area: inviting a person, making a mailbox
 * and making a recovery link. Each is one dialog, drawn once by the area's frame and opened from
 * a page's head, a row's menu or the Overview.
 */
interface Deeds {
	invite: (invited?: Invited) => void;
	/** Undefined on an instance whose configuration names its addresses: it makes them itself. */
	createMailbox?: () => void;
	recover: (person: Person) => void;
}

/** Longer than a dialog takes to leave the screen. */
const CLOSED_AFTER_MS = 500;

const DeedsContext = createContext<Deeds>({ invite: () => {}, recover: () => {} });
export const useDeeds = () => useContext(DeedsContext);

type Asked =
	{ deed: "invite"; invited?: Invited } | { deed: "mailbox" } | { deed: "recover"; person: Person };

export function DeedsProvider({ children }: { children: ReactNode }) {
	const { data: config } = useQuery({
		queryKey: queryKeys.config,
		queryFn: () => api.getConfig(),
		staleTime: Number.POSITIVE_INFINITY,
	});
	// The dialog asked for last stays drawn while it closes; asked for again, it starts afresh.
	const [asked, setAsked] = useState<Asked | null>(null);
	const [times, setTimes] = useState(0);
	const [open, setOpen] = useState(false);
	// Once it has closed it is let go of, and with it a link that is shown once.
	useEffect(() => {
		if (open || asked === null) return;
		const closed = setTimeout(() => setAsked(null), CLOSED_AFTER_MS);
		return () => clearTimeout(closed);
	}, [open, asked]);
	const ask = (next: Asked) => {
		setAsked(next);
		setTimes(times + 1);
		setOpen(true);
	};
	const configured = (config?.emailAddresses ?? []).length > 0;
	const dialog = { open, onOpenChange: setOpen };
	return (
		<DeedsContext.Provider
			value={{
				invite: (invited) => ask({ deed: "invite", invited }),
				createMailbox: configured ? undefined : () => ask({ deed: "mailbox" }),
				recover: (person) => ask({ deed: "recover", person }),
			}}
		>
			{children}
			{asked?.deed === "invite" ? (
				<InvitePerson key={times} {...dialog} invited={asked.invited} />
			) : asked?.deed === "mailbox" ? (
				<CreateMailbox key={times} {...dialog} domains={config?.domains ?? []} />
			) : asked?.deed === "recover" ? (
				<MakeRecoveryLink key={times} {...dialog} person={asked.person} />
			) : null}
		</DeedsContext.Provider>
	);
}
