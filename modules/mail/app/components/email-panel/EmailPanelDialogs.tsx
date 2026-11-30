// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { LayerDialog } from "@cloudflare/kumo";
import { t } from "../../i18n/index";
import type { Email } from "../../types/index";

interface EmailPanelDialogsProps {
	/** A message without an original: a sent message, or mail from before originals were kept. */
	sourceViewEmail: Email | null;
	/** The address of the mailbox on screen: a message from it was sent from here. */
	mailboxEmail?: string;
	onCloseSource: () => void;
}

function getSourceHeaders(msg: Email): { key: string; value: string }[] {
	if (msg.raw_headers) {
		try {
			const parsed = JSON.parse(msg.raw_headers);
			if (Array.isArray(parsed)) {
				return parsed.map((header) => ({
					key: header.key || header.name || "",
					value: String(header.value || ""),
				}));
			}
			if (typeof parsed === "object" && parsed !== null) {
				return Object.entries(parsed).map(([key, value]) => ({
					key,
					value: String(value),
				}));
			}
		} catch {
			// Fall through to field-based headers.
		}
	}

	const headers: { key: string; value: string }[] = [];
	if (msg.sender) headers.push({ key: "From", value: msg.sender });
	if (msg.recipient) headers.push({ key: "To", value: msg.recipient });
	if (msg.cc) headers.push({ key: "Cc", value: msg.cc });
	if (msg.bcc) headers.push({ key: "Bcc", value: msg.bcc });
	if (msg.subject) headers.push({ key: "Subject", value: msg.subject });
	if (msg.date) headers.push({ key: "Date", value: msg.date });
	if (msg.message_id) headers.push({ key: "Message-ID", value: msg.message_id });
	if (msg.in_reply_to) headers.push({ key: "In-Reply-To", value: msg.in_reply_to });
	if (msg.email_references) {
		headers.push({ key: "References", value: msg.email_references });
	}
	if (msg.thread_id) headers.push({ key: "X-Thread-ID", value: msg.thread_id });
	return headers;
}

export default function EmailPanelDialogs({
	sourceViewEmail,
	mailboxEmail,
	onCloseSource,
}: EmailPanelDialogsProps) {
	const sourceHeaders = sourceViewEmail ? getSourceHeaders(sourceViewEmail) : [];

	return (
		<LayerDialog.Root
			open={sourceViewEmail !== null}
			onOpenChange={(open) => {
				if (!open) onCloseSource();
			}}
		>
			<LayerDialog.Content size="xl">
				<LayerDialog.Title>{t("Message headers")}</LayerDialog.Title>
				<LayerDialog.Description>
					{sourceViewEmail?.subject || t("(no subject)")}
				</LayerDialog.Description>
				<LayerDialog.Body>
					{/* Why there is no original to show, and what the list is instead (ADR-0015). */}
					<p className="mb-3 text-sm text-kumo-subtle">
						{sourceViewEmail?.sender === mailboxEmail
							? t(
									"These are the fields Podbay handed to the sending service. The service gave the message its own date and message id, and those are not kept here, so a sent message has no original.",
								)
							: t(
									"This message arrived before Podbay kept originals, so it has none. These are the header fields that were stored.",
								)}
					</p>
					<table className="w-full text-sm border-collapse">
						<tbody>
							{sourceHeaders.map((header, idx) => (
								<tr
									// biome-ignore lint/suspicious/noArrayIndexKey: the rows are a message's fields in their order, made once and never reordered, and two fields can share a name
									key={`${header.key}-${idx}`}
									className={idx % 2 === 0 ? "bg-kumo-tint/50" : ""}
								>
									<th
										scope="row"
										className="py-1.5 px-3 text-left font-mono font-semibold text-kumo-default whitespace-nowrap align-top w-[160px]"
									>
										{header.key}
									</th>
									<td className="py-1.5 px-3 font-mono text-kumo-subtle break-all">
										{header.value}
									</td>
								</tr>
							))}
						</tbody>
					</table>
					{sourceHeaders.length === 0 && (
						<p className="text-sm text-kumo-subtle text-center py-8">
							{t("This message has no header data.")}
						</p>
					)}
				</LayerDialog.Body>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
