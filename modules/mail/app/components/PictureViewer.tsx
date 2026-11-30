// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The viewer of a message's pictures (ADR-0028, decisions 5 and 6): the app's own dialog, with
 * the picture as an `<img>` from a `blob:` address the app made from bytes it checked. No frame
 * and no script; the file name is shown as text and is the picture's text alternative.
 */
import { Button, LayerDialog } from "@cloudflare/kumo";
import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { useEffect } from "react";
import type { Pictures } from "../hooks/usePictures";
import { t } from "../i18n/index";
import { downloadPlain } from "../lib/attachments";
import type { Attachment } from "../types/index";

interface PictureViewerProps {
	offered: readonly Attachment[];
	pictures: Pictures;
	/** Where a picture downloads from: the chip's own link. */
	downloadUrl: (attachment: Attachment) => string;
}

export default function PictureViewer({ offered, pictures, downloadUrl }: PictureViewerProps) {
	const { at, held, viewerUrl, show, close } = pictures;
	const picture = at === null ? undefined : offered[at];
	const state = picture === undefined ? undefined : held.get(picture.id)?.state;
	const hasPrevious = at !== null && at > 0;
	const hasNext = at !== null && at < offered.length - 1;

	// The arrow keys step as Previous and Next do, while the viewer is open. The dialog's popup
	// stops the arrow keys from going further up (they are its own list's keys), so the window
	// hears them on their way down instead.
	useEffect(() => {
		if (at === null) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
			if (event.key === "ArrowLeft" && at > 0) {
				event.preventDefault();
				show(at - 1);
			} else if (event.key === "ArrowRight" && at < offered.length - 1) {
				event.preventDefault();
				show(at + 1);
			}
		};
		window.addEventListener("keydown", onKey, { capture: true });
		return () => window.removeEventListener("keydown", onKey, { capture: true });
	}, [at, offered.length, show]);

	return (
		<LayerDialog.Root
			open={picture !== undefined}
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			<LayerDialog.Content size="xl">
				<LayerDialog.Title>
					<span className="break-all">{picture?.filename ?? ""}</span>
				</LayerDialog.Title>
				<LayerDialog.Body>
					<div className="flex flex-col gap-3">
						{/* A finger on the picture pinches and pans; it does not swipe the sheet away. */}
						<div
							data-base-ui-swipe-ignore=""
							className="flex min-h-[200px] items-center justify-center rounded-lg bg-kumo-tint/30 p-2"
						>
							{state === "ready" && viewerUrl !== null && picture ? (
								<img
									src={viewerUrl}
									alt={picture.filename}
									className="max-h-[60dvh] max-w-full object-contain"
								/>
							) : state === "refused" ? (
								<p role="alert" className="text-sm text-kumo-danger">
									{t("This picture cannot be shown.")}
								</p>
							) : (
								<p role="status" className="text-sm text-kumo-subtle">
									{t("Loading the picture")}
								</p>
							)}
						</div>
						{offered.length > 1 && at !== null && (
							<div className="flex items-center justify-between gap-2">
								<Button
									variant="ghost"
									size="sm"
									icon={<CaretLeftIcon size={14} />}
									disabled={!hasPrevious}
									onClick={() => show(at - 1)}
								>
									{t("Previous")}
								</Button>
								<span className="text-sm text-kumo-subtle" aria-live="polite">
									{t("{index} of {count}", { index: at + 1, count: offered.length })}
								</span>
								<Button
									variant="ghost"
									size="sm"
									icon={<CaretRightIcon size={14} />}
									disabled={!hasNext}
									onClick={() => show(at + 1)}
								>
									{t("Next")}
								</Button>
							</div>
						)}
					</div>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t("Close")}>
					<LayerDialog.Action
						onClick={() => {
							if (picture) downloadPlain(downloadUrl(picture), picture.filename);
						}}
					>
						{t("Download")}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
