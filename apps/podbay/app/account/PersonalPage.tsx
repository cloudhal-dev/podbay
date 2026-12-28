// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Input } from "@cloudflare/kumo";
import { ApiError } from "@podbay/client/requests";
import { MAX_PERSON_NAME, personName } from "@podbay/contract/person-name";
import { LanguageAndAppearance, SettingsRow } from "@podbay/mail/app";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { message, Problem, Section } from "~/components/security/parts";
import { m, t } from "~/i18n";
import { changeName, type Me, sessionChanged, sessionKeys, useMe } from "~/lib/session";
import { Head, INSTANCE_ROLE } from "./parts";

const ROLE_MEANS = {
	owner: m("You manage the instance: its people, its mailboxes and its administrators."),
	admin: m("You manage the instance's people and mailboxes."),
	member: m("You use the mailboxes you were added to."),
} as const;

/** The person's name. The Worker decides what a name is; the same rule here only says so first. */
function NameForm({ now }: { now: string }) {
	const queryClient = useQueryClient();
	const [name, setName] = useState(now);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [saved, setSaved] = useState(false);

	async function save(event: FormEvent) {
		event.preventDefault();
		setSaved(false);
		const wanted = personName(name);
		if (wanted === null) {
			setError(
				t(
					"A name has a letter or a number in it, at most {count} characters, and no hidden characters.",
					{ count: MAX_PERSON_NAME },
				),
			);
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const kept = await changeName(wanted);
			await sessionChanged(queryClient, sessionKeys.me);
			setName(kept.name);
			setSaved(true);
		} catch (caught) {
			setError(
				caught instanceof ApiError && caught.status === 429
					? t("You changed your name too often today. Try again tomorrow.")
					: message(caught, t("Your name could not be changed.")),
			);
		} finally {
			setBusy(false);
		}
	}

	return (
		<form className="space-y-2" onSubmit={save}>
			<div className="flex flex-wrap items-center gap-2">
				<div className="min-w-48 flex-1">
					<Input
						aria-label={t("Your name")}
						className="w-full"
						autoComplete="name"
						value={name}
						onChange={(event) => {
							setName(event.target.value);
							setSaved(false);
						}}
						required
					/>
				</div>
				<Button type="submit" loading={busy} disabled={name.trim() === now}>
					{t("Save")}
				</Button>
			</div>
			<Problem text={error} />
			<p role="status" className="text-xs text-kumo-subtle">
				{saved ? t("Your name is changed.") : ""}
			</p>
		</form>
	);
}

/** Who the person is on the instance, and how the app speaks and looks to them. */
export default function PersonalPage() {
	const { data: me } = useMe();
	if (!me) return null;
	return (
		<>
			<Head
				title={t("Personal info")}
				about={t("Who you are here, and the language and look of the app.")}
			/>
			<About me={me} />
			<Section
				title={t("Language and appearance")}
				about={t("They take effect at once and go with your account to every browser.")}
			>
				<div className="-mb-5 border-t border-kumo-line [&>*:last-child]:border-b-0">
					<LanguageAndAppearance />
				</div>
			</Section>
		</>
	);
}

function About({ me }: { me: Me }) {
	return (
		<Section
			title={t("About you")}
			about={t(
				"Others on this instance see your name beside your address. Mail does not carry it.",
			)}
		>
			<div className="-mb-5 border-t border-kumo-line [&>*:last-child]:border-b-0">
				<SettingsRow name={t("Name")}>
					<NameForm now={me.user.name} />
				</SettingsRow>
				<SettingsRow
					name={t("Sign-in address")}
					about={t(
						"It says who you are to others and to the sign-in page, so it cannot be changed here.",
					)}
				>
					<span className="break-all">{me.user.email}</span>
				</SettingsRow>
				<SettingsRow name={t("Role")} about={t("Given by whoever manages the instance.")}>
					{t(INSTANCE_ROLE[me.role])}
					<p className="m-0 mt-0.5 text-xs text-kumo-subtle">{t(ROLE_MEANS[me.role])}</p>
				</SettingsRow>
			</div>
		</Section>
	);
}
