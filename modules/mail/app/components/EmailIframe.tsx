// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { Button } from "@cloudflare/kumo";
import DOMPurify from "dompurify";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type FrameReports, MAIL_FRAME_SANDBOX, nextFrameHeight } from "../../shared/index";
import { t } from "../i18n/index";
import { freshNonce, mailDocument, type Purifier, sanitizeMailHtml } from "../lib/mail-html";

interface EmailIframeProps {
	body: string;
	/** When true, iframe auto-sizes to content height instead of filling parent */
	autoSize?: boolean;
	/**
	 * The mailbox shows this message's remote images without being asked (ADR-0021): its answer
	 * says so. Nothing else starts the frame with remote content allowed.
	 */
	shownForSender?: boolean;
	/** Beside "Show images", for whoever may change the mailbox's list. */
	onAlwaysShow?: () => void;
	/** On a message whose images are shown that way, for whoever may change the list. */
	onStopShowing?: () => void;
	/**
	 * A message reported as phishing (ADR-0034, decisions 5 and 6): `off` until the reader turned
	 * links and pictures on for it, then `on`. Off, the frame has no link and loads nothing, and
	 * neither "Show images" nor "Always show images from this sender" is offered; on, both are
	 * on for this document. The warning above the message is the caller's.
	 */
	reported?: "off" | "on";
}

/**
 * Shows a message body. All the safety is in `~/lib/mail-html` (rule S4): the body is
 * sanitised, wrapped in a document with a strict content policy, and shown here in a sandboxed
 * frame without same-origin access. Remote content stays out until the reader asks for it, for
 * this message or, where the mailbox may be changed, for every message from its sender; or until
 * the mailbox's answer for the message says that its sender's images are shown (ADR-0021).
 *
 * The frame is cross-origin, so its height cannot be read; the one script the policy allows
 * posts it to this component.
 */
export default function EmailIframe({
	body,
	autoSize,
	shownForSender = false,
	onAlwaysShow,
	onStopShowing,
	reported,
}: EmailIframeProps) {
	const iframeRef = useRef<HTMLIFrameElement>(null);
	const [height, setHeight] = useState(autoSize ? 100 : 0);
	/**
	 * The document whose frame stands at its size (#43): it said its height, or it loaded and said
	 * nothing in the time the sizing script takes, as a message with no height of its own does. It
	 * is kept for that document only, as `allowedFor` is for a body: a new document is unmarked.
	 */
	const [sizedFor, setSizedFor] = useState<string | null>(null);
	/** The document of the frame on the page now, for the height message to mark. */
	const shown = useRef("");
	/**
	 * What the page has taken from the frame's document. The page holds the frame's limits itself
	 * (`nextFrameHeight`): it follows a bounded number of reports, up to a bounded height.
	 */
	const reports = useRef<{ document: string } & FrameReports>({ document: "", counts: new Map() });
	// Asked for per message: a new body starts with remote content hidden again.
	const [allowedFor, setAllowedFor] = useState<string | null>(null);
	// A reported message decides by itself: off until the reader turned both on (ADR-0034).
	const allowRemote =
		reported === undefined ? shownForSender || allowedFor === body : reported === "on";
	const links = reported !== "off";

	const handleMessage = useCallback(
		(event: MessageEvent) => {
			if (!autoSize) return;
			// Only accept messages from our own iframe
			if (event.source !== iframeRef.current?.contentWindow) return;
			if (event.data && typeof event.data === "object" && event.data.__emailIframeHeight) {
				if (reports.current.document !== shown.current)
					reports.current = { document: shown.current, counts: new Map() };
				const next = nextFrameHeight(
					reports.current,
					event.data.height,
					iframeRef.current?.clientWidth ?? 0,
				);
				if (next === null) return;
				setHeight(next);
				// The message came from the frame on the page now: its document stands at its size.
				setSizedFor(shown.current);
			}
		},
		[autoSize],
	);

	useEffect(() => {
		window.addEventListener("message", handleMessage);
		return () => window.removeEventListener("message", handleMessage);
	}, [handleMessage]);

	const sanitized = useMemo(
		() => sanitizeMailHtml(body, { allowRemote, links, purify: DOMPurify as unknown as Purifier }),
		[body, allowRemote, links],
	);
	// Shown for its sender: whether the message has remote content at all, to say so above it. The
	// renderer counts what it holds back, so it is asked once more, holding everything back.
	const remoteOfSender = useMemo(
		() =>
			shownForSender && reported === undefined
				? sanitizeMailHtml(body, {
						allowRemote: false,
						links,
						purify: DOMPurify as unknown as Purifier,
					}).blockedRemote
				: 0,
		[body, shownForSender, reported, links],
	);

	// One document per body. It is given to the frame once, as an attribute, and every document
	// gets its own frame element: assigning a second document to a frame that is still loading
	// the first leaves the frame blank.
	const frameDocument = useMemo(
		() =>
			body
				? mailDocument({
						sanitizedBody: sanitized.html,
						autoSize: autoSize === true,
						allowRemote,
						nonce: freshNonce(),
					})
				: "",
		[body, autoSize, allowRemote, sanitized],
	);

	shown.current = frameDocument;

	return (
		<>
			{sanitized.blockedRemote > 0 && reported === undefined && (
				<div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 mb-2 rounded-md bg-kumo-tint text-xs text-kumo-strong">
					<span>{t("Remote images are hidden to protect your privacy.")}</span>
					<div className="flex flex-wrap items-center gap-2">
						<Button variant="secondary" size="sm" onClick={() => setAllowedFor(body)}>
							{t("Show images")}
						</Button>
						{onAlwaysShow && (
							<Button variant="ghost" size="sm" onClick={onAlwaysShow}>
								{t("Always show images from this sender")}
							</Button>
						)}
					</div>
				</div>
			)}
			{remoteOfSender > 0 && (
				<div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 mb-2 rounded-md bg-kumo-tint text-xs text-kumo-strong">
					<span>{t("Images from this sender are always shown.")}</span>
					{onStopShowing && (
						<Button variant="secondary" size="sm" onClick={onStopShowing}>
							{t("Stop showing them")}
						</Button>
					)}
				</div>
			)}
			<iframe
				key={frameDocument}
				ref={iframeRef}
				srcDoc={frameDocument}
				className="block w-full border-0"
				style={autoSize ? { height: `${height}px` } : { height: "100%" }}
				sandbox={MAIL_FRAME_SANDBOX}
				title={t("Email content")}
				data-sized={autoSize && sizedFor === frameDocument ? "true" : undefined}
				onLoad={() => {
					// The sizing script keeps no time: it reports when the body's size changes, first at
					// the document's first layout, which comes before or just after load. A document
					// that reports nothing (one with no height of its own) is marked half a second after
					// load, a margin of many frames; a later report (a late picture) still moves the frame
					// after the mark. The timer marks this frame's own document, and no other.
					const loaded = frameDocument;
					setTimeout(() => {
						if (shown.current === loaded) setSizedFor(loaded);
					}, 500);
				}}
			/>
		</>
	);
}
