// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Mail's Worker side, as the shell takes it (ADR-0018, decision 2): its API routes, which the
 * shell mounts behind its one guard; the arrival of mail for the `email` handler, and its filing
 * for the `queue` handler (ADR-0030); its two
 * Durable Object classes, which the Worker's entry exports under the names `wrangler.jsonc`
 * gives them; the MCP endpoint and the switches of the optional features; the schema a mailbox
 * has in this code, for the health answer; and the few helpers the shell's own code uses. The
 * shell reaches mail only through this entry.
 */
export { EmailAgent } from "./agent";
export { receiveEmail } from "./arrival";
// What the guard is handed to reach a member's mailbox (ADR-0018: the guard imports no module).
export { enterMailbox, type MailVariables } from "./context";
export { MailboxDO } from "./durableObject";
// A notice of the instance leaves by the one call of the service (ADR-0042, decision 13).
export { leaveNotice, type Notice, type NoticeLeft } from "./durableObject/leaving";
export { MAILBOX_SCHEMA } from "./durableObject/migrations";
export type { MailEnv } from "./env";
export { consumeInbound, retryDelay } from "./filing";
export { ensureOwnAddress } from "./lib/addresses";
export { bodyWithin } from "./lib/body";
export { features } from "./lib/features";
export {
	AGENT_PATH_PART,
	agentRoute,
	type MailboxName,
	mailboxStub,
	routeToAgent,
} from "./lib/mailbox-rpc";
export { noticeAddress, noticeSender } from "./lib/notice-sender";
export { storageLimit } from "./lib/room";
export { handleMcp, MCP_ROUTE } from "./mcp/server";
export { app } from "./router";
export { closeLiveOf } from "./routes/live";
