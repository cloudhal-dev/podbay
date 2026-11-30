// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The words of the two mails the instance sends by itself (ADR-0042, decision 14): a code that
 * proves a recovery address, and a link to choose a new password. Fixed words, in the person's
 * language (their choice when it is not `system`, English otherwise), with three values put in:
 * the code or the link, and the time until which it works. No name, no mailbox, no address but
 * the recipient's, which only the envelope carries. The HTML is plain, with literal styles, and
 * holds nothing that is not escaped.
 *
 * The Worker does not import the app (rule D5), so these words are kept here, in each language
 * the app speaks; `test/unit/reset.test.ts` holds that every language has every message with
 * the same values.
 */
import type { LanguageChoice } from "@podbay/contract/choices";

export type NoticeLanguage = "en" | "tr";

/** The language of a person's notices: their choice, or English when they leave it to a device. */
export function noticeLanguage(choice: LanguageChoice | string | null | undefined): NoticeLanguage {
	return choice === "tr" ? "tr" : "en";
}

interface Words {
	readonly subject: string;
	/** Paragraphs; `{code}`, `{link}` and `{until}` are put in. */
	readonly lines: readonly string[];
}

export const NOTICE_WORDS: Readonly<
	Record<NoticeLanguage, Readonly<Record<"proof" | "reset", Words>>>
> = {
	en: {
		proof: {
			subject: "Your code for Podbay",
			lines: [
				"Someone gave this address as the recovery address of a Podbay account. To prove it is yours, type this code where it was asked for:",
				"{code}",
				"The code works until {until}.",
				"If you did not ask for it, do nothing: the address is not used until the code is typed.",
			],
		},
		reset: {
			subject: "Choose a new password for Podbay",
			lines: [
				"A new password was asked for the Podbay account whose recovery address this is. To choose one, open this link:",
				"{link}",
				"The link works once, until {until}. Choosing a new password signs the account out everywhere; its second step stays as it is.",
				"If you did not ask for it, do nothing: the password stays as it is.",
			],
		},
	},
	tr: {
		proof: {
			subject: "Podbay kodunuz",
			lines: [
				"Biri bu adresi bir Podbay hesabının kurtarma adresi olarak verdi. Adresin sizin olduğunu kanıtlamak için bu kodu istendiği yere yazın:",
				"{code}",
				"Kod şu zamana kadar geçerlidir: {until}.",
				"Bunu siz istemediyseniz hiçbir şey yapmayın: kod yazılana kadar adres kullanılmaz.",
			],
		},
		reset: {
			subject: "Podbay için yeni bir parola seçin",
			lines: [
				"Kurtarma adresi bu olan Podbay hesabı için yeni bir parola istendi. Bir parola seçmek için bu bağlantıyı açın:",
				"{link}",
				"Bağlantı bir kez ve şu zamana kadar çalışır: {until}. Yeni bir parola seçmek hesabın her yerdeki oturumunu kapatır; ikinci adımı olduğu gibi kalır.",
				"Bunu siz istemediyseniz hiçbir şey yapmayın: parola olduğu gibi kalır.",
			],
		},
	},
};

const HTML_ESCAPES: Readonly<Record<string, string>> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);

/** A time as the person reads it, in UTC, which the mail names. */
function timeWords(at: Date, language: NoticeLanguage): string {
	const formatted = new Intl.DateTimeFormat(language, {
		dateStyle: "medium",
		timeStyle: "short",
		timeZone: "UTC",
	}).format(at);
	return `${formatted} UTC`;
}

/** The subject, the text and the HTML of a notice, with its values put in. */
export function noticeWords(
	kind: "proof" | "reset",
	language: NoticeLanguage,
	values: { readonly code?: string; readonly link?: string; readonly until: Date },
): { subject: string; text: string; html: string } {
	const words = NOTICE_WORDS[language][kind];
	const filled = (line: string) =>
		line
			.replace("{code}", values.code ?? "")
			.replace("{link}", values.link ?? "")
			.replace("{until}", timeWords(values.until, language));
	const lines = words.lines.map(filled);
	const html = lines
		.map((line, index) => {
			const strong = index === 1;
			const style = strong
				? "font-family:sans-serif;font-size:18px;font-weight:bold;word-break:break-all;"
				: "font-family:sans-serif;font-size:14px;";
			const text = escapeHtml(line);
			return strong && values.link !== undefined
				? `<p style="${style}"><a href="${text}" style="color:#1a56db;">${text}</a></p>`
				: `<p style="${style}">${text}</p>`;
		})
		.join("\n");
	return { subject: words.subject, text: lines.join("\n\n"), html };
}
