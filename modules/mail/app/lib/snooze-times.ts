// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The times the app offers to snooze a conversation until (ADR-0010, decision 2): later today,
 * tomorrow, next week, and a date and time, in this device's time zone. Pure functions: the
 * menus show what these return, and the unit tests hold them. What travels is the instant in
 * UTC; the mailbox refuses a time that is not still to come, and so does the app first.
 */
import { snoozeRefusal } from "../../shared/index";
import { m, t } from "../i18n/index";
import type { LaterChoice } from "./sending-words";

/** The hours the app means by "later today" and by the morning of a day. */
const EVENING = 18;
const MORNING = 8;
/** "Later today" is offered while it is at least this far away. */
const AT_LEAST_MS = 60 * 60_000;

/**
 * Later today (this evening, while that is an hour away or more), tomorrow morning, and the
 * morning of next Monday (a week from tomorrow when tomorrow is Monday, so the two differ).
 */
export function snoozeChoices(now: Date): LaterChoice[] {
	const at = (days: number, hour: number) => {
		const time = new Date(now);
		time.setDate(time.getDate() + days);
		time.setHours(hour, 0, 0, 0);
		return time;
	};
	const choices: LaterChoice[] = [];
	const evening = at(0, EVENING);
	if (evening.getTime() - now.getTime() >= AT_LEAST_MS) {
		choices.push({ name: m("Later today"), at: evening });
	}
	choices.push({ name: m("Tomorrow"), at: at(1, MORNING) });
	// 1 is Monday. From a Sunday, Monday is tomorrow, so next week is the Monday after it.
	const toMonday = (8 - now.getDay()) % 7 || 7;
	choices.push({ name: m("Next week"), at: at(toMonday === 1 ? 8 : toMonday, MORNING) });
	return choices;
}

/** What is wrong with a time a person picked, or `null` when a conversation can be snoozed until it. */
export function snoozeTimeRefusal(at: Date, now: Date): string | null {
	if (Number.isNaN(at.getTime())) return t("Choose a date and a time.");
	if (snoozeRefusal(at.getTime(), now.getTime()) !== null) {
		return t("Choose a time that is still to come.");
	}
	return null;
}
