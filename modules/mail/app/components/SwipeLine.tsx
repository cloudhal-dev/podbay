// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { ArchiveIcon, TrashIcon } from "@phosphor-icons/react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import type { LineSwipe } from "../../shared/index";
import { usePhone } from "../hooks/useDisplay";
import { t } from "../i18n/index";
import {
	followed,
	moveKind,
	pastThreshold,
	release,
	type SwipeDeed,
	swipeOffered,
} from "../lib/line-swipe";

/** How long a line that slid out waits to come back when the list still has it after the deed. */
const BACK_AFTER_MS = 4000;
/** How soon after a swipe a tap is the swipe's own, and opens nothing. */
const TAP_AFTER_SWIPE_MS = 400;

/** What the line itself is given: where it is drawn while the finger moves it. */
export interface SwipeLook {
	style: CSSProperties | undefined;
	className: string;
}

interface Touch {
	id: number;
	x: number;
	y: number;
	width: number;
	kind: "swipe" | "scroll" | null;
}

/**
 * A line of a list that a finger can swipe (ADR-0039): only a shortcut for the line's own
 * button, on a phone, to a touch, never while a line is ticked. The line follows the finger once
 * the move is more sideways than up or down; past 40 percent of its width it shows the deed
 * behind it, and letting go there does `onDeed`. Letting go before, a second touch, a scroll or
 * the page losing the focus bring it back and do nothing. Where `deed` is `null` it follows a
 * little and comes back. Assistive technology does not reach it, and loses nothing: the line's
 * button, its box and the toolbar are unchanged.
 */
export default function SwipeLine({
	choice,
	ticked,
	deed,
	onDeed,
	children,
}: {
	choice: LineSwipe;
	/** How many lines are ticked: while any is, the toolbar acts and a swipe does not. */
	ticked: number;
	/** What a swipe does on this line, here. */
	deed: SwipeDeed | null;
	onDeed: (deed: SwipeDeed) => void;
	children: (look: SwipeLook) => ReactNode;
}) {
	const phone = usePhone();
	const [offset, setOffset] = useState(0);
	/** Whether the finger moves the line now: then it follows without easing. */
	const [following, setFollowing] = useState(false);
	const touch = useRef<Touch | null>(null);
	const offsetNow = useRef(0);
	/** The width of the line when the finger came down: the threshold is a part of it. */
	const width = useRef(0);
	/** When a swipe ended, so the tap the browser may send just after it opens nothing. */
	const swipedAt = useRef(0);
	const back = useRef<ReturnType<typeof setTimeout> | null>(null);

	const moveTo = (to: number) => {
		offsetNow.current = to;
		setOffset(to);
	};
	const cancel = () => {
		touch.current = null;
		setFollowing(false);
		moveTo(0);
	};

	// A scroll of the list, or the page losing the focus, cancels a swipe on its way.
	useEffect(() => {
		if (!following) return;
		const stop = () => {
			touch.current = null;
			setFollowing(false);
			offsetNow.current = 0;
			setOffset(0);
		};
		const hidden = () => {
			if (document.visibilityState === "hidden") stop();
		};
		window.addEventListener("scroll", stop, { capture: true, passive: true });
		window.addEventListener("blur", stop);
		document.addEventListener("visibilitychange", hidden);
		return () => {
			window.removeEventListener("scroll", stop, { capture: true });
			window.removeEventListener("blur", stop);
			document.removeEventListener("visibilitychange", hidden);
		};
	}, [following]);
	useEffect(
		() => () => {
			if (back.current !== null) clearTimeout(back.current);
		},
		[],
	);

	const past = pastThreshold(offset, width.current, deed);
	const Icon = deed === "delete" ? TrashIcon : ArchiveIcon;
	const look: SwipeLook = {
		style: offset === 0 ? undefined : { transform: `translateX(${offset}px)` },
		// Up and down stay the browser's, and so does zooming with two fingers; sideways is the line's.
		className: `${swipeOffered({ choice, phone, pointer: "touch", ticked }) ? "touch-pan-y touch-pinch-zoom" : ""} ${
			following ? "" : "transition-transform duration-150 motion-reduce:transition-none"
		} ${offset === 0 ? "" : "relative bg-kumo-base"}`,
	};

	return (
		// A second way for a finger only: the line's own button, its box and the toolbar do every
		// deed it does.
		<div
			className={offset === 0 ? "relative" : "relative overflow-hidden"}
			onPointerDown={(event) => {
				if (touch.current !== null) {
					// A second finger: the swipe is not one any more.
					cancel();
					return;
				}
				if (
					!event.isPrimary ||
					!swipeOffered({ choice, phone, pointer: event.pointerType, ticked })
				) {
					return;
				}
				width.current = event.currentTarget.getBoundingClientRect().width;
				touch.current = {
					id: event.pointerId,
					x: event.clientX,
					y: event.clientY,
					width: width.current,
					kind: null,
				};
			}}
			onPointerMove={(event) => {
				const now = touch.current;
				if (now === null || event.pointerId !== now.id) return;
				const dx = event.clientX - now.x;
				const dy = event.clientY - now.y;
				if (now.kind === null) {
					now.kind = moveKind(dx, dy);
					if (now.kind === null) return;
					if (now.kind === "scroll") {
						// Up or down is a scroll: the line does not move, and the browser has it.
						touch.current = null;
						return;
					}
					event.currentTarget.setPointerCapture?.(event.pointerId);
					setFollowing(true);
				}
				moveTo(followed(dx, deed));
			}}
			onPointerUp={(event) => {
				const now = touch.current;
				if (now === null || event.pointerId !== now.id) return;
				touch.current = null;
				setFollowing(false);
				if (now.kind !== "swipe") return;
				swipedAt.current = Date.now();
				const done = release(offsetNow.current, now.width, deed);
				if (done === null) {
					moveTo(0);
					return;
				}
				// The line slides out and the deed is done, by the line's own request.
				moveTo(Math.sign(offsetNow.current) * now.width);
				onDeed(done);
				// The list reads itself again and the line goes. If it is still there (the deed
				// was refused, say), it comes back.
				if (back.current !== null) clearTimeout(back.current);
				back.current = setTimeout(() => moveTo(0), BACK_AFTER_MS);
			}}
			onPointerCancel={(event) => {
				if (touch.current !== null && event.pointerId === touch.current.id) cancel();
			}}
			onClickCapture={(event) => {
				// Only the tap of the finger that swiped, which comes at once if it comes at all.
				if (Date.now() - swipedAt.current > TAP_AFTER_SWIPE_MS) return;
				swipedAt.current = 0;
				event.preventDefault();
				event.stopPropagation();
			}}
			onDragStartCapture={(event) => {
				// On a phone a touch that moves a line sideways is the swipe, never the drag.
				if (touch.current !== null) event.preventDefault();
			}}
		>
			{offset !== 0 && (
				<div
					aria-hidden="true"
					className={`absolute inset-0 flex items-center gap-2 px-4 text-sm font-medium ${
						offset > 0 ? "justify-start" : "justify-end"
					} ${
						past
							? deed === "delete"
								? "bg-kumo-danger text-kumo-inverse"
								: "bg-kumo-brand text-kumo-inverse"
							: "bg-kumo-recessed text-kumo-subtle"
					}`}
				>
					{past && (
						<>
							<Icon size={18} />
							<span>{deed === "delete" ? t("Delete") : t("Archive")}</span>
						</>
					)}
				</div>
			)}
			{children(look)}
		</div>
	);
}
