// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { Button, DropdownMenu } from "@cloudflare/kumo";
import {
	ArchiveIcon,
	ArrowLeftIcon,
	ArrowSquareOutIcon,
	ArrowsInLineVerticalIcon,
	ArrowsOutLineVerticalIcon,
	BellIcon,
	BellSlashIcon,
	CaretLeftIcon,
	CaretRightIcon,
	CodeIcon,
	DotsThreeVerticalIcon,
	EnvelopeSimpleIcon,
	MagnifyingGlassIcon,
	PaperPlaneTiltIcon,
	PencilSimpleIcon,
	PrinterIcon,
	ShieldWarningIcon,
	StarIcon,
	TrashIcon,
	TrayIcon,
	WarningOctagonIcon,
	XIcon,
} from "@phosphor-icons/react";
import IconButton from "@podbay/ui/icon-button";
import { Folders } from "../../../shared/index";
import { usePhone } from "../../hooks/useDisplay";
import { t } from "../../i18n/index";
import { TOUCH_SMALL_BUTTON as TOUCH, TOUCH_ROW_GAP } from "../../lib/touch";
import type { Email, Folder, Label } from "../../types/index";
import LabelMenu from "../LabelMenu";
import MoveMenu from "../MoveMenu";
import SnoozeMenu from "../SnoozeMenu";

interface EmailPanelToolbarProps {
	email: Email;
	/** The folder the conversation is in; it decides which actions make sense. */
	folder?: string;
	isDraftFolder: boolean;
	isSending: boolean;
	moveToFolders: Folder[];
	labels: readonly Label[];
	/** Shown beside the list: there is no list to go back to, only a pane to close. */
	inPane: boolean;
	/** The open message waits to leave (ADR-0016): nothing here files it. */
	waiting?: boolean;
	onBack: () => void;
	/** Steps to the conversation above or below this one in the list it was opened from. */
	onNewer?: () => void;
	onOlder?: () => void;
	showSteps: boolean;
	onSendDraft: () => void;
	onEditDraft: () => void;
	onArchive: () => void;
	onSpam: () => void;
	/** Reports the message open last as phishing (ADR-0034); left out where it is not offered. */
	onReportPhishing?: () => void;
	onNotSpam: () => void;
	onDelete: () => void;
	onMarkUnread: () => void;
	onToggleStar: () => void;
	onMove: (folderId: string) => void;
	onMoveToLabel: (label: Label) => void;
	onLabel: (labelId: string, give: boolean) => void;
	onViewSource: () => void;
	onPrintAll: () => void;
	/** Opens or folds every message of the conversation. Left out when there is only one. */
	onToggleAll?: () => void;
	allExpanded: boolean;
	onFindFromSender: () => void;
	/** Snoozes the conversation until a time (ADR-0010); offered for what is in the Inbox. */
	onSnooze: (until: string) => void;
	/** Brings the conversation back from Snoozed now. */
	onUnsnooze: () => void;
	/** Whether the conversation is muted, and its two deeds. */
	muted: boolean;
	onMute: () => void;
	onUnmute: () => void;
}

/**
 * The bar above an open conversation, in the order a mail client keeps it: back; then what
 * removes the conversation from here (archive, spam, delete); then what files it (unread, move).
 * On a phone every button has room for a finger (#52), so the bar holds fewer: the spam button,
 * the star and the steps to the next conversation are at the top of More there.
 */
export default function EmailPanelToolbar({
	email,
	folder,
	isDraftFolder,
	isSending,
	moveToFolders,
	labels,
	inPane,
	waiting,
	onBack,
	onNewer,
	onOlder,
	showSteps,
	onSendDraft,
	onEditDraft,
	onArchive,
	onSpam,
	onReportPhishing,
	onNotSpam,
	onDelete,
	onMarkUnread,
	onToggleStar,
	onMove,
	onMoveToLabel,
	onLabel,
	onViewSource,
	onPrintAll,
	onToggleAll,
	allExpanded,
	onFindFromSender,
	onSnooze,
	onUnsnooze,
	muted,
	onMute,
	onUnmute,
}: EmailPanelToolbarProps) {
	const phone = usePhone();
	const spam = !waiting && !isDraftFolder && folder !== Folders.SENT;
	return (
		<div
			className={`flex h-12 shrink-0 items-center gap-1 ${TOUCH_ROW_GAP} border-b border-kumo-line px-3 print:hidden`}
		>
			{inPane ? (
				<IconButton
					label={t("Close the conversation")}
					icon={<XIcon size={18} />}
					onClick={onBack}
					className={TOUCH}
				/>
			) : (
				<IconButton
					label={t("Back to list")}
					icon={<ArrowLeftIcon size={18} />}
					onClick={onBack}
					className={TOUCH}
				/>
			)}
			<span className="w-2 max-md:hidden" aria-hidden="true" />

			{/* A message that waits to leave is filed by nothing: its own deeds are above it. */}
			{waiting ? null : (
				<>
					{isDraftFolder ? (
						<>
							<Button
								variant="primary"
								size="sm"
								icon={<PaperPlaneTiltIcon size={16} />}
								onClick={onSendDraft}
								loading={isSending}
								className={TOUCH}
							>
								{isSending ? t("Sending") : t("Send")}
							</Button>
							<Button
								variant="secondary"
								size="sm"
								icon={<PencilSimpleIcon size={16} />}
								onClick={onEditDraft}
								className={TOUCH}
							>
								{t("Edit")}
							</Button>
						</>
					) : (
						<>
							{/* A conversation in Sent goes only to Trash (ADR-0014, decision 5). */}
							{folder !== Folders.ARCHIVE && folder !== Folders.SENT && (
								<IconButton
									label={t("Archive")}
									icon={<ArchiveIcon size={18} />}
									onClick={onArchive}
									className={TOUCH}
								/>
							)}
							{phone ? null : folder === Folders.SPAM ? (
								<IconButton
									label={t("Not spam")}
									icon={<TrayIcon size={18} />}
									onClick={onNotSpam}
								/>
							) : (
								folder !== Folders.SENT && (
									<IconButton
										label={t("Report spam")}
										icon={<WarningOctagonIcon size={18} />}
										onClick={onSpam}
									/>
								)
							)}
						</>
					)}
					<IconButton
						label={folder === Folders.TRASH ? t("Delete forever") : t("Delete")}
						icon={<TrashIcon size={18} />}
						onClick={onDelete}
						className={TOUCH}
					/>
					<span className="mx-1 h-5 w-px bg-kumo-line max-md:hidden" aria-hidden="true" />
					{folder === Folders.INBOX && (
						<SnoozeMenu size={18} onSnooze={onSnooze} className={TOUCH} />
					)}
					{folder === Folders.SNOOZED && (
						<IconButton
							label={t("Unsnooze")}
							icon={<TrayIcon size={18} />}
							onClick={onUnsnooze}
							className={TOUCH}
						/>
					)}
					{!isDraftFolder && (
						<IconButton
							label={t("Mark as unread")}
							icon={<EnvelopeSimpleIcon size={18} />}
							onClick={onMarkUnread}
							className={TOUCH}
						/>
					)}
					<MoveMenu
						folders={moveToFolders}
						labels={labels}
						onMove={onMove}
						onMoveToLabel={onMoveToLabel}
						className={TOUCH}
					/>
					{!isDraftFolder && (
						<LabelMenu labels={labels} targets={[email]} onChange={onLabel} className={TOUCH} />
					)}
					{!phone && (
						<IconButton
							label={email.starred ? t("Unstar") : t("Star")}
							icon={
								<StarIcon
									size={18}
									weight={email.starred ? "fill" : "regular"}
									className={email.starred ? "text-kumo-warning" : ""}
								/>
							}
							onClick={onToggleStar}
						/>
					)}
				</>
			)}

			<div className={`ml-auto flex items-center gap-1 ${TOUCH_ROW_GAP}`}>
				{showSteps && !phone && (
					<>
						<IconButton
							label={t("Newer")}
							icon={<CaretLeftIcon size={16} />}
							onClick={() => onNewer?.()}
							disabled={!onNewer}
						/>
						<IconButton
							label={t("Older")}
							icon={<CaretRightIcon size={16} />}
							onClick={() => onOlder?.()}
							disabled={!onOlder}
						/>
					</>
				)}
				<DropdownMenu>
					<DropdownMenu.Trigger
						render={
							<Button
								variant="ghost"
								shape="square"
								size="sm"
								icon={<DotsThreeVerticalIcon size={18} weight="bold" />}
								aria-label={t("More")}
								title={t("More")}
								className={TOUCH}
							/>
						}
					/>
					<DropdownMenu.Content align="center">
						{phone && (
							<>
								{!waiting && (
									<DropdownMenu.Item icon={StarIcon} onClick={onToggleStar}>
										{email.starred ? t("Unstar") : t("Star")}
									</DropdownMenu.Item>
								)}
								{spam &&
									(folder === Folders.SPAM ? (
										<DropdownMenu.Item icon={TrayIcon} onClick={onNotSpam}>
											{t("Not spam")}
										</DropdownMenu.Item>
									) : (
										<DropdownMenu.Item icon={WarningOctagonIcon} onClick={onSpam}>
											{t("Report spam")}
										</DropdownMenu.Item>
									))}
								{showSteps && (
									<>
										<DropdownMenu.Item
											icon={CaretLeftIcon}
											onClick={() => onNewer?.()}
											disabled={!onNewer}
										>
											{t("Newer")}
										</DropdownMenu.Item>
										<DropdownMenu.Item
											icon={CaretRightIcon}
											onClick={() => onOlder?.()}
											disabled={!onOlder}
										>
											{t("Older")}
										</DropdownMenu.Item>
									</>
								)}
								<DropdownMenu.Separator />
							</>
						)}
						{onToggleAll && (
							<DropdownMenu.Item
								icon={allExpanded ? ArrowsInLineVerticalIcon : ArrowsOutLineVerticalIcon}
								onClick={onToggleAll}
							>
								{allExpanded ? t("Collapse all") : t("Expand all")}
							</DropdownMenu.Item>
						)}
						<DropdownMenu.Item icon={PrinterIcon} onClick={onPrintAll}>
							{t("Print all")}
						</DropdownMenu.Item>
						<DropdownMenu.LinkItem
							icon={ArrowSquareOutIcon}
							href={typeof window === "undefined" ? "#" : window.location.href}
							target="_blank"
							rel="noopener"
						>
							{t("Open in a new tab")}
						</DropdownMenu.LinkItem>
						{!waiting && !isDraftFolder && (
							<DropdownMenu.Item
								icon={muted ? BellIcon : BellSlashIcon}
								onClick={muted ? onUnmute : onMute}
							>
								{muted ? t("Unmute") : t("Mute")}
							</DropdownMenu.Item>
						)}
						{onReportPhishing && (
							<DropdownMenu.Item icon={ShieldWarningIcon} onClick={onReportPhishing}>
								{t("Report phishing")}
							</DropdownMenu.Item>
						)}
						<DropdownMenu.Separator />
						<DropdownMenu.Item icon={MagnifyingGlassIcon} onClick={onFindFromSender}>
							{t("Find messages from this sender")}
						</DropdownMenu.Item>
						<DropdownMenu.Item icon={CodeIcon} onClick={onViewSource}>
							{email.has_original ? t("Show original") : t("Show message headers")}
						</DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu>
			</div>
		</div>
	);
}
