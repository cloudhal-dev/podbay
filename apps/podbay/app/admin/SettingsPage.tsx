// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Badge, Banner, Button, Loader, Radio, useKumoToastManager } from "@cloudflare/kumo";
import { refusalWords } from "@podbay/client/requests";
import {
	STORAGE_LIMITS,
	type StorageLimit,
	type StoragePlan,
} from "@podbay/contract/storage-limit";
import { api, queryKeys, useStorageLimit } from "@podbay/mail/app";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { useFreshProof } from "~/components/FreshProof";
import { m, t } from "~/i18n";
import { writeStorageLimit } from "~/lib/session";
import Card from "./Card";
import PageHead from "./PageHead";
import { useAdminTitle } from "./useAdminTitle";

/** The two plans the platform names, in the order they are offered (ADR-0027, decision 4). */
const PLANS: readonly (readonly [StoragePlan, string])[] = [
	["free", m("Workers Free: 1 GB")],
	["paid", m("Workers Paid: 10 GB")],
];

/**
 * The instance's settings (#127), in sections of rows: what the instance is, read only, since it
 * is set where the instance is deployed; and the limit of a mailbox's size (ADR-0027, decision 4). A Worker
 * cannot read the plan of its account, so an owner or administrator says which it is. Until one
 * is chosen the instance reads as the Free plan's, the smaller, and says so. Saving needs fresh
 * proof and is written to the audit log. Where the Free plan is chosen, its daily allowance of
 * writes is said (ADR-0040, decision 9): Podbay cannot read how much of it is left.
 */
export default function SettingsPage() {
	useAdminTitle(t("Settings"));
	const limit = useStorageLimit();
	const { data: config } = useQuery({
		queryKey: queryKeys.config,
		queryFn: () => api.getConfig(),
		staleTime: Number.POSITIVE_INFINITY,
	});
	const queryClient = useQueryClient();
	const withFreshProof = useFreshProof();
	const toasts = useKumoToastManager();
	const [plan, setPlan] = useState<StoragePlan>("free");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	// The stored plan, once it is read; a plan being chosen is not written over by a read again.
	// biome-ignore lint/correctness/useExhaustiveDependencies: filled when the stored limit arrives, and only then
	useEffect(() => {
		if (limit.data) setPlan(limit.data.limit === STORAGE_LIMITS.paid ? "paid" : "free");
	}, [limit.data?.limit]);

	async function save() {
		setSaving(true);
		setError(null);
		const chosen: StorageLimit = STORAGE_LIMITS[plan];
		try {
			const saved = await withFreshProof(() => writeStorageLimit(chosen));
			queryClient.setQueryData(queryKeys.storage.limit, saved);
			// Every mailbox's reading is weighed against the new limit.
			void queryClient.invalidateQueries({ queryKey: ["storage"] });
			toasts.add({ title: t("The limit is saved") });
		} catch (caught) {
			setError(refusalWords(caught, t("The limit could not be saved.")));
		} finally {
			setSaving(false);
		}
	}

	return (
		<>
			<PageHead
				crumbs={[{ label: t("Settings") }]}
				title={t("Settings")}
				description={t("What this instance is set to, for every mailbox on it.")}
			/>
			<div className="space-y-4">
				<Card title={t("This instance")} flush>
					<Row name={t("Web address")} about={t("Where this app is opened.")}>
						{window.location.host}
					</Row>
					<Row
						name={t("Domains")}
						about={t("What a mailbox's address can end in. Set where the instance is deployed.")}
					>
						{config && (config.domains.join(", ") || t("none"))}
					</Row>
					<Row
						name={t("Assistant")}
						about={t(
							"A model that reads mail and drafts answers. Off unless it is switched on where the instance is deployed.",
						)}
					>
						{config && <OnOff on={config.features.agent} />}
					</Row>
					<Row
						name={t("Access for programs (MCP)")}
						about={t(
							"Programs reach a mailbox with a person's key. Off unless it is switched on where the instance is deployed.",
						)}
					>
						{config && <OnOff on={config.features.mcp} />}
					</Row>
				</Card>
				<Card title={t("Mailboxes")} flush>
					<Row
						name={t("Size of a mailbox")}
						about={t(
							"How large the text and the search index of one mailbox may grow; files and messages as they arrived are kept in the storage bucket (R2) and do not count. It depends on the plan of the Cloudflare account this instance runs in, which Podbay cannot read. A mailbox warns its members at 80%, refuses new mail at 95% and refuses new drafts and messages at 98%.",
						)}
					>
						{limit.isError ? (
							<Banner variant="error" text={t("The limit could not be read.")} />
						) : !limit.data ? (
							<Loader />
						) : (
							<div className="grid gap-4">
								{limit.data.assumed && (
									<Banner
										variant="alert"
										text={t("No plan was chosen yet: every mailbox is weighed against 1 GB.")}
									/>
								)}
								<Radio.Group
									value={plan}
									onValueChange={(chosen) => setPlan(chosen as StoragePlan)}
								>
									<Radio.Legend className="sr-only">{t("The plan of the account")}</Radio.Legend>
									{PLANS.map(([option, label]) => (
										<Radio.Item key={option} label={t(label)} value={option} />
									))}
								</Radio.Group>
								{plan === "free" && (
									<p className="m-0 text-sm text-kumo-subtle">
										{t(
											"On the Workers Free plan your account writes at most 100,000 rows a day to all its mailboxes together, and deleting counts. When they are used, no mailbox takes new mail and nothing can be deleted until 00:00 UTC.",
										)}
									</p>
								)}
								{error && (
									<p role="alert" className="m-0 text-sm text-kumo-danger">
										{error}
									</p>
								)}
								<div>
									<Button variant="primary" loading={saving} onClick={() => void save()}>
										{t("Save")}
									</Button>
								</div>
							</div>
						)}
					</Row>
				</Card>
				<Card title={t("Security")} flush>
					<Row
						name={t("Authenticator app")}
						about={t(
							"Whoever manages the instance signs in with a second step. This cannot be turned off.",
						)}
					>
						{t("Required for owners and administrators")}
					</Row>
				</Card>
			</div>
		</>
	);
}

/** One setting: what it is and what it means on the left, its value or its control on the right. */
function Row({ name, about, children }: { name: string; about: string; children: ReactNode }) {
	return (
		<div className="grid gap-x-8 gap-y-2 border-b border-kumo-line px-4 py-3.5 last:border-b-0 md:grid-cols-2">
			<div className="min-w-0">
				<h3 className="m-0 text-sm font-medium text-kumo-default">{name}</h3>
				<p className="m-0 mt-0.5 text-sm text-kumo-subtle">{about}</p>
			</div>
			<div className="min-w-0 text-sm text-kumo-default wrap-anywhere">{children}</div>
		</div>
	);
}

/** Whether an optional part of the instance runs: it is said here and set where it is deployed. */
function OnOff({ on }: { on: boolean }) {
	return <Badge variant={on ? "success" : "outline"}>{on ? t("On") : t("Off")}</Badge>;
}
