// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The API as the shell puts it together (ADR-0018, decision 1): one guard, then the shell's own
 * routes, then each module's. Every API route goes through the guard: it must be in the route
 * table, a request that changes state must come from the app's own origin, and unless the route
 * is public there must be a session with the right the table names. Nothing after it checks
 * access again.
 */
import { type ApiContext, guardWith } from "@podbay/auth/middleware";
import { mailboxAddressFor } from "@podbay/mail/shared";
import { enterMailbox, type MailVariables, app as mail } from "@podbay/mail/worker";
import { Hono } from "hono";
import { account } from "./routes/account";
import { audit } from "./routes/audit";
import { choices } from "./routes/choices";
import { figures } from "./routes/figures";
import { people } from "./routes/people";
import { recovery } from "./routes/recovery";
import { reset } from "./routes/reset";
import { storageLimitRoutes } from "./routes/storage-limit";
import { templates } from "./routes/templates";
import type { Env } from "./types";

const app = new Hono<ApiContext<Env>>();

// The guard is a package and imports no module: what it needs of mail is handed in here, how an
// address in a path is read and what a member's request is given to reach the mailbox.
const guard = guardWith<Env, MailVariables>({ mailboxAddress: mailboxAddressFor, enterMailbox });

app.use("/api/*", guard);

app.route("/", account);
app.route("/", audit);
app.route("/", choices);
app.route("/", figures);
app.route("/", people);
app.route("/", recovery);
app.route("/", reset);
app.route("/", storageLimitRoutes);
app.route("/", templates);
app.route("/", mail);

export { app };
