// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge, Banner, Button, Input, Loader, useKumoToastManager } from "@cloudflare/kumo";
import type { AddressView } from "@podbay/mail/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useConfirm } from "~/components/Confirm";
import { useFreshProof } from "~/components/FreshProof";
import { dateLanguage, t } from "~/i18n";
import { reasonWords } from "~/lib/sending-words";
import { sessionKeys } from "~/lib/session";
import { queryKeys } from "~/queries/keys";
import api, { refusalWords } from "~/services/api";
import Card from "./Card";

/** A day the instance noted, as a person reads it. Kept as a day in UTC, shown as one. */
const day = (value: string) =>
	new Date(`${value}T00:00:00Z`).toLocaleDateString(dateLanguage(), {
		dateStyle: "medium",
		timeZone: "UTC",
	});

/**
 * What the instance was told and has seen of one address (ADR-0036, decision 12), and nothing
 * more: never that it "works", is "verified" or is "owned". A row proves none of that. What it
 * has seen is told only to a member of the mailbox (`observed`); for anyone else the Worker
 * withholds it, and the screen says nothing about it.
 */
function seen(address: AddressView, observed: boolean): string[] {
	const lines = [
		address.configured
			? t("Its domain is one this instance was set up to take mail for.")
			: t("Its domain is not one this instance was set up to take mail for."),
	];
	if (!observed) {
		if (!address.own) {
			lines.push(
				t(
					"Mail reaches it only once the platform sends it to Podbay, by a catch-all of its domain or a rule for this address.",
				),
			);
		}
		return lines;
	}
	if (address.arrivedOn !== null) {
		lines.push(t("Mail last arrived for it on {date}.", { date: day(address.arrivedOn) }));
	} else if (!address.own) {
		lines.push(
			t(
				"No mail has arrived for it yet. Mail reaches it only once the platform sends it to Podbay, by a catch-all of its domain or a rule for this address.",
			),
		);
	}
	if (address.leftOn !== null) {
		lines.push(t("A message last left from it on {date}.", { date: day(address.leftOn) }));
	}
	if (address.refused !== null) {
		lines.push(
			t("The sending service refused a message from it on {date}: {reason}", {
				date: day(address.refused.on),
				reason: reasonWords(address.refused.code),
			}),
		);
	}
	return lines;
}

/**
 * The addresses of a mailbox, for someone who manages the instance (ADR-0036): its own address
 * and its aliases, what the instance has seen of each, giving an alias and taking one. Giving
 * and taking need fresh proof, and the Worker decides; each is a line of the record its owners
 * read. Managing addresses reaches no mail and gives no membership.
 */
export default function MailboxAddresses({ mailboxId }: { mailboxId: string }) {
	const queryClient = useQueryClient();
	const toasts = useKumoToastManager();
	const withFreshProof = useFreshProof();
	const confirm = useConfirm();
	const answer = useQuery({
		queryKey: queryKeys.addresses(mailboxId),
		queryFn: () => api.listAddresses(mailboxId),
		retry: false,
	});
	const [address, setAddress] = useState("");
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	async function change(what: string, fallback: string, action: () => Promise<unknown>) {
		setBusy(what);
		setError(null);
		try {
			await withFreshProof(action);
		} catch (caught) {
			setError(refusalWords(caught, fallback));
		} finally {
			setBusy(null);
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: queryKeys.addresses(mailboxId) }),
				queryClient.invalidateQueries({ queryKey: queryKeys.members.history(mailboxId) }),
				// A member who manages the instance writes from the mailbox's addresses too.
				queryClient.invalidateQueries({ queryKey: queryKeys.mailboxes.all }),
				queryClient.invalidateQueries({ queryKey: sessionKeys.me }),
			]);
		}
	}

	function give(event: FormEvent) {
		event.preventDefault();
		const typed = address.trim();
		void change("give", t("The address could not be added."), async () => {
			const given = await api.giveAddress(mailboxId, typed);
			setAddress("");
			toasts.add({
				title: given.wasAnothers
					? t(
							"{address} was another mailbox's address before. Mail sent to it now reaches this mailbox.",
							{ address: given.address },
						)
					: t("Address added"),
			});
		});
	}

	async function take(alias: string) {
		const sure = await confirm({
			title: t("Take {address} from this mailbox?", { address: alias }),
			body: t(
				"Mail sent to it afterwards is refused. What arrived through it stays in the mailbox, and a message waiting to be sent from it is not sent.",
			),
			action: t("Take the address"),
			destructive: true,
		});
		if (!sure) return;
		void change(`take-${alias}`, t("The address could not be taken away."), () =>
			api.takeAddress(mailboxId, alias),
		);
	}

	if (answer.isPending) {
		return (
			<div className="flex justify-center py-6">
				<Loader />
			</div>
		);
	}
	if (answer.isError) {
		return <Banner variant="error" text={t("The addresses of this mailbox could not be read.")} />;
	}
	const list = answer.data.addresses;
	const aliases = list.filter((one) => !one.own).length;

	return (
		<div className="space-y-5">
			<Card
				title={t("Addresses")}
				description={t(
					"Mail sent to any of these addresses is filed in this mailbox, and its members can write from each of them. An address added here receives mail only once the platform sends that mail to Podbay: a catch-all of its domain, or a rule for the address, which whoever deploys this instance makes.",
				)}
			>
				{!answer.data.observed && (
					<p className="m-0 mb-3 text-sm text-kumo-subtle">
						{t(
							"You are not a member of this mailbox, so when mail last arrived at its addresses or left from them is not shown to you.",
						)}
					</p>
				)}
				<ul className="m-0 list-none rounded-lg border border-kumo-line p-0 divide-y divide-kumo-line">
					{list.map((one) => (
						<li key={one.address} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2">
							<div className="min-w-0 flex-1">
								<p className="m-0 flex flex-wrap items-center gap-2 break-all text-sm text-kumo-default">
									{one.address}
									{one.own && <Badge variant="secondary">{t("Own address")}</Badge>}
								</p>
								<ul className="m-0 mt-1 list-none space-y-0.5 p-0 text-xs text-kumo-subtle">
									{seen(one, answer.data.observed).map((line) => (
										<li key={line}>{line}</li>
									))}
								</ul>
							</div>
							{!one.own && (
								<Button
									variant="ghost"
									size="sm"
									loading={busy === `take-${one.address}`}
									disabled={busy !== null}
									onClick={() => void take(one.address)}
								>
									{t("Remove")}
								</Button>
							)}
						</li>
					))}
				</ul>
				{error && (
					<p role="alert" className="mt-3 text-sm text-kumo-danger">
						{error}
					</p>
				)}
			</Card>

			<Card
				title={t("Add an address")}
				description={t(
					"At most {limit} addresses besides its own. An address can belong to one mailbox only.",
					{ limit: answer.data.limit },
				)}
			>
				{aliases >= answer.data.limit ? (
					<p className="m-0 text-sm text-kumo-subtle">
						{t("This mailbox has as many addresses as it may.")}
					</p>
				) : (
					<form onSubmit={give} className="flex flex-wrap items-end gap-2">
						<div className="min-w-48 flex-1">
							<Input
								label={t("Address")}
								className="w-full"
								type="email"
								size="sm"
								value={address}
								onChange={(e) => setAddress(e.target.value)}
								required
							/>
						</div>
						<Button type="submit" variant="secondary" size="sm" loading={busy === "give"}>
							{t("Add")}
						</Button>
					</form>
				)}
			</Card>
		</div>
	);
}
