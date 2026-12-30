// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

/** Centralised query key factories for cache invalidation. */
export const queryKeys = {
	mailboxes: {
		all: ["mailboxes"] as const,
		detail: (id: string) => ["mailboxes", id] as const,
	},
	emails: {
		list: (mailboxId: string, params: Record<string, string>) =>
			["emails", mailboxId, params] as const,
		detail: (mailboxId: string, emailId: string) => ["emails", mailboxId, emailId] as const,
		thread: (mailboxId: string, threadId: string) =>
			["emails", mailboxId, "thread", threadId] as const,
		original: (mailboxId: string, emailId: string) =>
			["emails", mailboxId, "original", emailId] as const,
	},
	folders: {
		list: (mailboxId: string) => ["folders", mailboxId] as const,
		/** Mail that arrived and is not filed yet (ADR-0030). */
		arrivals: (mailboxId: string) => ["folders", mailboxId, "arrivals"] as const,
	},
	labels: {
		list: (mailboxId: string) => ["labels", mailboxId] as const,
	},
	rules: {
		list: (mailboxId: string) => ["rules", mailboxId] as const,
		autoReply: (mailboxId: string) => ["rules", mailboxId, "auto-reply"] as const,
		imageSenders: (mailboxId: string) => ["rules", mailboxId, "image-senders"] as const,
		trustedSenders: (mailboxId: string) => ["rules", mailboxId, "trusted-senders"] as const,
	},
	search: {
		results: (mailboxId: string, query: string, page: number) =>
			["search", mailboxId, query, page] as const,
	},
	config: ["config"] as const,
	accessKeys: ["access-keys"] as const,
	templates: {
		list: ["templates"] as const,
		detail: (id: string) => ["templates", id] as const,
	},
	members: {
		list: (mailboxId: string) => ["members", mailboxId] as const,
		history: (mailboxId: string) => ["members", mailboxId, "history"] as const,
		managerChanges: (mailboxId: string) => ["members", mailboxId, "manager-changes"] as const,
	},
	registry: ["registry"] as const,
	/** How full a mailbox is (ADR-0027), and the instance's limit. */
	storage: {
		mailbox: (mailboxId: string) => ["storage", mailboxId] as const,
		limit: ["storage", "limit"] as const,
	},
	/** A mailbox's exports (ADR-0032), the signed-in person's own. */
	exports: (mailboxId: string) => ["exports", mailboxId] as const,
	/** Figures (ADR-0019): a mailbox's own, and the instance's. */
	figures: {
		mailbox: (mailboxId: string) => ["figures", "mailbox", mailboxId] as const,
		instance: ["figures", "instance"] as const,
	},
	/** A mailbox's addresses, for someone who manages the instance (ADR-0036). */
	addresses: (mailboxId: string) => ["registry", mailboxId, "addresses"] as const,
};
