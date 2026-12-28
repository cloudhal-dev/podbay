// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { isMailboxId } from "@podbay/contract/mailbox-id";
import { api, keptUnderAddresses, moveToIds, queryKeys } from "@podbay/mail/app";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useParams, useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";
import { managesInstance } from "~/admin/AdminLayout";
import { pathById } from "~/lib/path-by-id";
import { useMe } from "~/lib/session";

/**
 * A page about one mailbox, named by its id (ADR-0049, decisions 7 to 9). A link saved before
 * names the mailbox by its address: it is looked up in the lists the person has, and the page's
 * address is replaced by the id's. No request ever carries the address; one that names no mailbox
 * of theirs is `missing`.
 */
export default function MailboxById({
	children,
	missing,
}: {
	children: ReactNode;
	missing: ReactNode;
}) {
	const { mailboxId = "" } = useParams({ strict: false });
	const router = useRouter();
	const { pathname, searchStr } = useLocation();
	const { data: me, isPending } = useMe();
	const [old, setOld] = useState(keptUnderAddresses);
	const byId = isMailboxId(mailboxId);
	const manages = !byId && managesInstance(me?.role);
	const registry = useQuery({
		queryKey: queryKeys.registry,
		queryFn: api.listRegistry,
		enabled: manages,
	});

	const wanted = mailboxId.toLowerCase();
	const id = byId
		? undefined
		: [...(me?.mailboxes ?? []), ...(registry.data ?? [])].find((one) => one.address === wanted)
				?.id;
	useEffect(() => {
		if (id !== undefined)
			router.history.replace(`${pathById(pathname, mailboxId, id)}${searchStr}`);
	}, [id, mailboxId, pathname, searchStr, router]);

	// What the browser kept under an address moves before the mailbox is drawn, which reads it.
	useEffect(() => {
		if (!old || isPending) return;
		if (me) moveToIds(me.user.id, me.mailboxes);
		setOld(false);
	}, [old, isPending, me]);

	if (byId) return old ? null : children;
	if (id !== undefined || isPending || (manages && registry.isPending)) return null;
	return missing;
}
