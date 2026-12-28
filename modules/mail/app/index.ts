// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Mail's app side, as the shell takes it (ADR-0018, decision 2): its four screens, which the
 * shell's route tree mounts under a mailbox; the message being written, which the shell keeps
 * above its pages; a mailbox's figures, which the administration area shows; mail's API and
 * what the shell's screens read of it; and `hostMail`, by which the shell hands mail the parts
 * of its own that mail uses. The shell reaches mail's app side only through this entry.
 */

// The screens and what the frame keeps.
export { ComposeSession } from "./components/ComposeSession";
export { default as MailboxFigures } from "./components/figures/MailboxFigures";
export { default as StorageMeter } from "./components/StorageMeter";
// A line of the settings, and the two choices about the whole app, for the person's account.
export { default as LanguageAndAppearance } from "./components/settings/LanguageAndAppearance";
export { default as SettingsRow } from "./components/settings/Row";
export { useUIStore } from "./hooks/useUIStore";
// The shell's parts mail uses, handed in once (./host.ts).
export { type DisplayStore, hostMail, type MailDisplay, type MailHost, type Signed } from "./host";
// What the shell does for mail when the session changes.
export { keptUnderAddresses, moveToIds } from "./lib/entries-by-id";
// Figures the administration area sums, and the words of a refusal of the sending service.
export { mailboxesToSum, pointsOf, SUM_BOUND, sumFigures, totalOf } from "./lib/figures";
export { closeLive } from "./lib/live";
export { forgetAllSearches, keepSearchesOf } from "./lib/past-searches";
export { reasonWords } from "./lib/sending-words";
export { useFeatures } from "./queries/config";
export { useFolders } from "./queries/folders";
export { queryKeys } from "./queries/keys";
export { useCreateMailbox, useDeleteMailbox, useMailboxes } from "./queries/mailboxes";
export { useStorageLimit } from "./queries/storage";
export { default as EmailListRoute } from "./routes/email-list";
export { default as MailboxRoute } from "./routes/mailbox";
export { default as SearchResultsRoute } from "./routes/search-results";
export { default as SettingsRoute } from "./routes/settings";
// Mail's API, and the requests every screen of the app makes through it.
export { api } from "./services/api";
export type { MailboxRole, Member, MemberChange } from "./types";
