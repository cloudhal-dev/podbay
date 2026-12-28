// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, DropdownMenu, LayerDialog } from "@cloudflare/kumo";
import { AlarmIcon, CalendarBlankIcon } from "@phosphor-icons/react";
import DateTimeField from "@podbay/ui/controls/date-time-field";
import { type FormEvent, useState } from "react";
import { t } from "../i18n/index";
import { fieldValue, timeWords } from "../lib/sending-words";
import { snoozeChoices, snoozeTimeRefusal } from "../lib/snooze-times";

/**
 * The choices of a snooze inside a menu that is already open (a line's menu): each is shown with
 * its date and time before it is chosen, and the last asks for a date and time of its own.
 */
export function SnoozeChoices({
	onSnooze,
	onPick,
}: {
	onSnooze: (until: string) => void;
	onPick: () => void;
}) {
	return (
		<>
			{snoozeChoices(new Date()).map((choice) => (
				<DropdownMenu.Item key={choice.name} onClick={() => onSnooze(choice.at.toISOString())}>
					<span className="flex w-full items-baseline justify-between gap-6">
						<span>{t(choice.name)}</span>
						<span className="text-xs text-kumo-subtle">{timeWords(choice.at)}</span>
					</span>
				</DropdownMenu.Item>
			))}
			<DropdownMenu.Separator />
			<DropdownMenu.Item icon={CalendarBlankIcon} onClick={onPick}>
				{t("Pick a date and time")}
			</DropdownMenu.Item>
		</>
	);
}

/**
 * A date and a time to snooze until, in this device's time zone, shown back before it is taken
 * (ADR-0010, decision 2). What is handed on is the instant in UTC.
 */
export function SnoozeDialog({
	open,
	onOpenChange,
	onSnooze,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onSnooze: (until: string) => void;
}) {
	// It opens on tomorrow at this time, so the field holds a time that can be taken.
	const [picked, setPicked] = useState(() => fieldValue(new Date(Date.now() + 24 * 60 * 60_000)));
	const now = new Date();
	const time = new Date(picked);
	const refusal = picked === "" ? null : snoozeTimeRefusal(time, now);

	function choose(event: FormEvent) {
		event.preventDefault();
		event.stopPropagation();
		if (picked === "" || snoozeTimeRefusal(time, new Date()) !== null) return;
		onOpenChange(false);
		onSnooze(time.toISOString());
	}

	return (
		<LayerDialog.Root open={open} onOpenChange={onOpenChange}>
			<LayerDialog.Content size="sm">
				<LayerDialog.Title>{t("Snooze until")}</LayerDialog.Title>
				<LayerDialog.Description>
					{t(
						"The time is in this device's time zone. Until then the conversation waits in Snoozed.",
					)}
				</LayerDialog.Description>
				<LayerDialog.Body>
					<form id="snooze-until" onSubmit={choose} className="space-y-3">
						<DateTimeField
							label={t("Date and time")}
							value={picked}
							min={fieldValue(now)}
							onChange={setPicked}
							required
						/>
						{refusal === null && picked !== "" ? (
							<p className="m-0 text-sm text-kumo-default">
								{t("It comes back {time}.", { time: timeWords(time) })}
							</p>
						) : (
							<p role="alert" className="m-0 text-sm text-kumo-danger">
								{refusal ?? t("Choose a date and a time.")}
							</p>
						)}
					</form>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t("Cancel")}>
					<LayerDialog.Action
						type="submit"
						form="snooze-until"
						disabled={picked === "" || refusal !== null}
					>
						{t("Snooze")}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}

/**
 * "Snooze" as a button of its own (ADR-0010): on a line of the Inbox and above an open
 * conversation. A menu of the app's times, and a date and time.
 */
export default function SnoozeMenu({
	onSnooze,
	onOpenChange,
	size = 16,
	className,
}: {
	onSnooze: (until: string) => void;
	/** Told when the menu opens and closes: a line keeps the button it hangs from shown. */
	onOpenChange?: (open: boolean) => void;
	size?: number;
	/** The button's own classes: above an open conversation, its area for a finger on a phone. */
	className?: string;
}) {
	const [picking, setPicking] = useState(false);
	return (
		<>
			<DropdownMenu onOpenChange={onOpenChange}>
				<DropdownMenu.Trigger
					render={
						<Button
							variant="ghost"
							shape="square"
							size="sm"
							icon={<AlarmIcon size={size} />}
							aria-label={t("Snooze")}
							title={t("Snooze")}
							className={className}
						/>
					}
				/>
				<DropdownMenu.Content align="center">
					<DropdownMenu.Group>
						<DropdownMenu.Label>{t("Snooze until")}</DropdownMenu.Label>
						<SnoozeChoices onSnooze={onSnooze} onPick={() => setPicking(true)} />
					</DropdownMenu.Group>
				</DropdownMenu.Content>
			</DropdownMenu>
			{picking && <SnoozeDialog open onOpenChange={setPicking} onSnooze={onSnooze} />}
		</>
	);
}
