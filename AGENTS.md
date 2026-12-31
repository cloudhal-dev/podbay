# AGENTS.md — Podbay

One page for coding agents and new engineers. The design is in [docs/architecture.md](docs/architecture.md); the decisions are in [docs/adr/](docs/adr/README.md); the full rules are in [docs/engineering-rules.md](docs/engineering-rules.md).

## What this repo is

Podbay is self-hosted mail that runs entirely in the user's own Cloudflare account: Email Routing in, the `send_email` binding out, a Durable Object per mailbox, raw messages and attachments in R2. It started from Cloudflare's `agentic-inbox` reference app ([`NOTICE`](NOTICE), [`copies.json`](copies.json)) and is being built into a product. **Nothing here is ready for real mail yet.** Where the work stands and what comes next is in [docs/roadmap.md](docs/roadmap.md).

```
 Browser ──► podbay Worker (Hono): fetch · email            apps/podbay: index.html + app/ (single-page app,
 MCP client      │   guard: route table → session → membership     TanStack Router, Kumo), served
                 ├── D1 (accounts, sessions, mailboxes, memberships, audit)     as static assets
                 ├── MailboxDO (one per mailbox, SQLite)
                 ├── R2 (attachments)
                 └── optional, off by default: EmailAgent (Workers AI), /mcp (stateless, per-key)
```

## Commands

```bash
pnpm install          # once; pnpm 12, Node 24 or newer
pnpm check            # lint → static checks → typecheck → unit tests → build → budgets (what CI runs)
pnpm test:workerd [name]   # handlers in the real Workers runtime, every binding local, two suites, four files
                      #   at a time (scripts/test-workerd.ts; about three minutes); with a name, only the files that hold it
pnpm e2e              # the built app in the installed Chrome, under its real headers, on its own throwaway
                      #   instance; every binding local, all outside traffic caught by a proxy (about 6 min)
pnpm dev              # local development on http://localhost:5173, simulated mail, no account;
                      #   first writes .dev.vars (generated secrets) and applies the local D1 migrations
PODBAY_STATE_DIR=<dir> pnpm exec vite preview   # the built app with its real response headers, on its own
                      #   throwaway data (apply migrations there: wrangler d1 migrations apply DB --local --persist-to <dir>)
node scripts/auth-ddl.ts --check   # the auth migrations still produce Better Auth's schema (--delta: what to add)
node scripts/budgets.ts            # after a build: the app's first load, the whole app and the Worker against their budgets
pnpm docs:build       # the documentation site from docs/ into apps/docs/dist, its links, scripts and headers
                      #   checked (CI runs it too; docs:dev to write)
pnpm format           # Biome formatting and safe fixes
pnpm static [name]    # one static check: pins, copies, licences, names, secrets, account, imports, sender,
                      #   inbound, storage, outward, urls, inputs, html, charts, controls, dialogs, messages, hosts, site, workflows, headers, generated, compat, ledger, vendored, docs, guidance,
                      #   ratchets, schemas, migrations, auth-ddl
node scripts/checks/headers.ts --write   # after changing packages/platform/security-headers.ts or apps/podbay/shared/page-headers.ts
node scripts/pins.ts --resolve [names]   # newest stable version that is at least 3 days old (network, read-only)
pnpm pins:outdated                       # pins that are behind (network, read-only)
node scripts/checks/copies.ts --fix      # after editing a seed file: set its status and add the notice
node scripts/checks/ratchets.ts --update # after paying down debt: lower the baseline (never raise it)
node scripts/checks/ledger.ts --stale     # Cloudflare facts that are unverified or older than 90 days (a report, exit 0)
node scripts/commits.ts <base>..<head>    # every commit after <base>: a conventional subject and its author's sign-off
node scripts/repo-settings.ts             # GitHub's settings and rulesets against their record in .github/, with your own gh
                                          #   login (GET only); CI's weekly run does the part its own token can read (--token)
```

Deliver a test message to the local server:

```bash
curl -X POST 'http://localhost:5173/cdn-cgi/local/email?from=a@sender.test&to=hello@example.com' --data-binary @message.eml
```

## Layout

- `apps/podbay/` — the app: the shell and the Worker's entry (ADR-0018). Every command runs from the repository's root; `wrangler.jsonc`, `.dev.vars.example`, `migrations/`, the build (`dist/`) and the local data (`.wrangler/state`) stay at the root by the project lead's decision of 2026-11-30 (the Vite plugin reads the local secrets beside `wrangler.jsonc`, and `.claude/settings.json` keeps them unread there), and the root's `vite.config.ts` hands on to `apps/podbay/vite.config.ts`. In it:
- `apps/podbay/workers/` — the shell's Worker: `app.ts` (entry, `fetch`, `email` and `queue`; it exports the Durable Object classes under their names), `index.ts` (the API put together: the one guard, made with mail's parts, the shell's routes, then mail's), `routes/` (account and setup, a person's choices, people, recovery, reset), `lib/` (the shell's own stores: a person's choices, a person's templates, and the reader of the audit log; and `arrival-lines.ts`, the entrypoint that writes the log lines of the `email` handler, whose own event names the sender and the recipient), `types.ts` (the generated Env).
- `apps/podbay/app/` — the single-page app's shell (`index.html` and `public/` beside it): `router.tsx` (the route tree, which mounts mail's screens and hands mail the shell's parts it uses, `hostMail`), the screens of signing in, accounts, a person's own account and the administration area (`routes/`, `account/`, `admin/`, `components/security/`), `lib/session.ts` and `lib/auth-client.ts`, a person's choices (`hooks/useDisplay.ts`), fresh proof (`components/FreshProof.tsx`), and the shell's words (`i18n/`, its own Turkish catalog). Mail's screens are mail's (`modules/mail/app/`).
- `packages/` — what the parts of the product share, with no product logic, each a workspace package (ADR-0018): `platform/` (`@podbay/platform`: `log.ts`, the only module that writes logs, and `security-headers.ts`, the response headers and the two content policies, the page's made with the hash of the one inline script the shell hands it); `client/` (`@podbay/client`, how every part of the app asks the Worker: `ApiError`, `Said`, `refusalWords` and one request with a time limit, and `at`, the path of a request, with the words of a refusal handed in by each part, `sayRefusals`; only the app runs it); `ui/` (`@podbay/ui`, the design components every screen uses, on Kumo, with no words of their own: `Confirm.tsx` and `useConfirm`, `IconButton.tsx`, `CopyButton.tsx`, `Tile.tsx`, the one chart of counts by day in `charts/` (loaded lazily, the only importer of `echarts`), and in `controls/` the wrappers of controls Kumo lacks; only the app runs it); `auth/` (`@podbay/auth`, sign-in and access, one entry per file: Better Auth configuration, `authorize.ts`, the route table, the guard (`middleware.ts`, made by `guardWith` with what it needs of mail, handed in by the shell, since a package imports no module), the D1 index store, invitations and members, `keys.ts` for program keys, `fresh.ts` for fresh proof, `used-codes.ts` so an authenticator code is used once, `recovery.ts` for recovery links, `second-step.ts`, the app owners and administrators must have, `reset.ts`, a recovery address and its link, `person.ts`, a person's own name, `public-limits.ts`, the limits of the public routes per client address, `secrets.ts`, and `place.ts`, where the instance's data rests, ADR-0029); `contract/` (`@podbay/contract`: `fresh-proof.ts`, the code of an answer that asks for fresh proof, `person-name.ts`, what a person's name may be, `rights.ts`, the instance's roles and the two rights that belong to no module (mail's are in `packages/auth/authorize.ts`), and `choices.ts`, the form of a person's choices with the two that belong to no module (mail's are in `modules/mail/shared/mail-choices.ts`)); `i18n/` (`@podbay/i18n`: the message runtime, which names no catalog and is handed each one, `dates.ts`, and `rich.ts`, a message with elements inside it; the shell's catalogs are in `apps/podbay/app/i18n/`, handed in by `apps/podbay/app/i18n/index.ts`, and mail's in `modules/mail/app/i18n/`, handed in by its `index.ts`). A package imports its own files, other packages and what its manifest declares, and nothing else (`pnpm static imports`).
- `modules/` — the product's areas, each a workspace package with three entries (ADR-0018). `mail/` (`@podbay/mail`): `worker/` (its entry `index.ts`; `router.ts`, mail's API routes; `arrival.ts`, inbound mail: the original kept and handed to the queue; `filing.ts`, the queue's consumer and the only code that parses mail (ADR-0030); `env.ts`, the bindings mail uses; `context.ts`, a request to mail's API behind the guard and `enterMailbox`, the part the guard is handed to reach a member's mailbox; `routes/` (mailbox registry, keys, reply and forward, the original of a message, the connection to the open app, and the rest); `durableObject/` (`MailboxDO`; `live.ts` wraps its every method, so a write tells the open app; outgoing mail waits there and leaves from its one alarm: `submissions.ts` has the states, `leaving.ts` the one call of the send binding, for a message and for a notice of the instance (`leaveNotice`), `alarm.ts` the one that sets the alarm; a mailbox's rules for incoming mail run where a message is filed: `rules.ts`, and `auto-reply.ts` for the reply the mailbox sends by itself; an export of the whole mailbox is made by the same alarm a step at a time, `exports.ts` and `export-steps.ts`, with the zip records in `lib/zip.ts` and a message without an original rebuilt by `lib/rebuilt.ts`, ADR-0032); `lib/` (pure helpers: `filenames.ts`, `features.ts`, `list-options.ts`, `mailbox-rpc.ts`, the one way to a mailbox's objects, `storage-keys.ts`, the one maker of keys, `models.ts` with every Workers AI model id, `ai.ts`); `agent/` (the assistant) and `mcp/server.ts` (the MCP endpoint; its tool list is `shared/mcp-tools.ts`), both optional features), `shared/` (what both sides run: `inbound.ts`, which picks a mailbox by the envelope and is read by the shell's guard too; `live.ts`, the one message a mailbox sends the open app, four counters and no mail; `html-text.ts`; `mail-frame.ts`, the one inline script with the hash the page's policy names; `attachment-risk.ts`; `trusted-senders.ts`, whose proven mail a block of its domain does not stop (ADR-0035); `rules.ts`, a mailbox's filters, blocked senders and automatic reply, with `rules-schema.ts` its strict half, which the entry does not give; `mail-choices.ts`, mail's choices; and the rest), `app/` (its screens, hooks, queries and requests, through its entry `index.ts`; `host.ts`, the shell's parts mail uses, handed in by the shell since mail never imports it; `i18n/`, mail's words and its own Turkish catalog; `lib/mail-html.ts`, the only renderer of mail HTML). A side imports itself and its `shared/`, packages, another module's exported entry and what its manifest declares; the shell reaches a module only by an entry (`pnpm static imports`); mail takes sign-in and access by the name `@podbay/auth`, and no module reaches the shell by a path.
- `apps/podbay/shared/` — the shell's code both its sides import, where the shell is going (ADR-0018; the alias `shared/*`): `page-headers.ts` (the page's headers, with mail's frame script; `apps/podbay/public/_headers` is generated from it), `choices.ts` (the schema of a person's choices, joined from the contract's two and mail's own; `choices-schema.ts` is its strict half, loaded by the Worker only), `refusals.ts` (every refusal code, the shell's own and mail's, joined for the app's words), and the shell's own shapes: `audit.ts`, `figures.ts`, `templates.ts` (with `templates-schema.ts`). What joins a module's part, or is the shell's own product, is here and never in a package. No Node-only and no browser-only API.
- `migrations/` — D1: `0001_auth.sql` is generated by Better Auth and never edited; `0002_index.sql` is Podbay's index (roles, mailboxes, memberships, audit); `0003` to `0006` add invitations, keys, the second step (generated, like `0001`) and recovery links; `0007` adds a person's choices; `0008` is mail's count of what the whole instance sent, for its cap; `0009` the counts that limit the public routes; `0012` where the instance's data rests and how a mailbox's object is named. Additive only.
- `test/unit/` — tier 0, pure code in Node (the mail renderer runs against jsdom; the assistant runs against the fake model in `test/helpers/fake-ai.ts`). `test/workerd/` — tier 3, the Workers runtime; `test/workerd-agent/` — the same with the assistant and MCP switched on: their gates (`gate.test.ts`) and the MCP endpoint with its keys end to end (`mcp.test.ts`). `apps/podbay/test/e2e/` — tier 6, the built app in a real browser (`pnpm e2e`): `scripts/e2e-server.ts` builds it, gives it secrets of its own and a fresh state directory and serves it with every binding local; `fixtures.ts` watches each page from outside (requests, messages, dialogs, new windows, policy violations) and `proxy.ts` is the browser's only way out, so "no request left" is a fact about the whole browser and not about what a debugger happened to see.
- `scripts/` — Node-only tooling: `pins.ts`, `check-static.ts`, `checks/`.
- `apps/docs/` — the documentation site (ADR-0050, proposed), published by hand at `podbay.cloudhal.dev` with the lead's word: Astro and Starlight make its pages from `docs/`, which stays the one source, so no page but the home page is committed. `site/pages.ts` says which documents have one; a new document is named there or the build stops. Its `wrangler.jsonc` is a Worker of files alone, apart from Podbay's; the app and the site import nothing of each other.
- `docs/` — architecture, feature scope, sign-in and access, engineering rules, ADRs; `docs/cloudflare/` (the ledger of Cloudflare facts); `docs/security/` (audit records).
- `.claude/skills/` — `security-audit` (Cloudflare's, vendored, never edited) and `podbay-security` (the trust boundaries; load it for any change that touches one).

## Hard rules

Short form; the full text and the reason for each is in [docs/engineering-rules.md](docs/engineering-rules.md). **A rule without an automated check is not a rule**, so the table under it says which checks exist today.

1. **Latest, pinned.** Every dependency is one exact stable version, at least three days old when installed, written once in the catalog of `pnpm-workspace.yaml`; a package names it as `catalog:`. A 0.x package needs a dated `pinExceptions` entry in the root `package.json`. (V1, V3, V6)
2. **Original work only.** No code, schema, test, text, translation or asset from any other mail product, and no other product named in this repository. No dependency under AGPL or GPL. A file that came from the seed stays listed in `copies.json`; when you change one, run `node scripts/checks/copies.ts --fix`. (S17, S15)
3. **Deny by default.** Every API route is in `packages/auth/route-table.ts` with the right it needs; the guard refuses a route that is not there. Access is decided only by `authorize` in `packages/auth/authorize.ts`. A person who is not a member of a mailbox gets 404, whatever their instance role: managing is not reading. The one exception is who the members are: an owner or administrator of the instance sees and changes them without a membership, with fresh proof and on a record the mailbox's owners read. Accounts are never created over HTTP. (S1, S10)
4. **Mail is hostile bytes.** Route by the envelope recipient, never by a header. A name or id from a message or a request is never part of a storage name: it only looks a row up (`modules/mail/shared/inbound.ts`), a mailbox's objects are named from its row by `modules/mail/worker/lib/mailbox-rpc.ts`, and keys are made by `lib/storage-keys.ts` and read from rows (ADR-0029, `pnpm static storage`). (S2, S3)
5. **One renderer, one log.** Mail HTML reaches the screen only through `modules/mail/app/lib/mail-html.ts` and the mail frame; remote content stays blocked until the reader allows it. The page's content policy and the frame's are one design: the frame inherits the page's, so a change to either goes through `test/unit/content-policy.test.ts`. An attachment is a download, and one that can do harm is handed over only to the app's own POST. Logs are written only through `packages/platform/log.ts` and never carry a body, a subject or an address. (S4, S7)
6. **Optional features are off by default.** The agent and MCP run only when `AGENT_ENABLED` or `MCP_ENABLED` is exactly `"true"`. Tests and local development never call a model or send real mail. (D7)
7. **A change to a trust boundary ships a regression test**: sign-in, authorisation, mail rendering, attachments, the sender check, the agent and MCP, tokens, exports, CI and releases. Load `.claude/skills/podbay-security` first. (S18)
8. **Cloudflare facts come from current sources**, never memory: the docs page as `index.md`, the OpenAPI document, the changelog. Record the URL, the date and a quote in `docs/cloudflare/ledger.json`. (V5)
9. **Dependency direction.** The UI never imports Worker code; the Worker never imports the UI; Worker-reachable code imports no Node-only module. (D5)
10. **Nothing runs under `cloudhal.com`.** The project's site, demos and test mail domains live under `cloudhal.dev` (home: `podbay.cloudhal.dev`). A running Podbay renders strangers' mail and must not share a site with services that hold sessions. ([ADR-0003](docs/adr/0003-project-home-on-cloudhal-dev.md))
11. **Debt only shrinks.** `ratchets.json` records lint warnings and oversized files. Lower it when you pay debt down; never raise it. New files get no exemption. (D1, D4, S7)
12. **Conventional commits, signed off** (`git commit -s`). A contract, a persisted format or a sticky name (a binding, a queue, a Durable Object class) needs an RFC first. (D12)

### Where each rule stands

[docs/status.md](docs/status.md) lists which check holds which rule today, what is not enforced yet, and the known debt and gaps. Read it before relying on a control, and update it in the same change that adds a check or closes a gap.

## How to work here

The method for each kind of work is a skill in `.claude/skills/`. Load the one that matches **before** editing; an agent that cannot load skills reads the file. Every change starts with `podbay-change`.

| Skill | Use it when |
|---|---|
| `podbay-change` | You start any change, are about to commit, or touch a decision. The order of work, what "done" means, and how to treat the developer's machine |
| `podbay-security` | The change touches a trust boundary (hard rule 7): Podbay's boundaries, their invariants and their proof |
| `security-audit` | The method `podbay-security` applies: Cloudflare's security audit skill, vendored unedited (`pnpm static vendored`). Never changed here |
| `podbay-audit` | The project lead asks for a full security audit: all six phases of `security-audit`, a record in `docs/security/audits/`. Never on your own |
| `podbay-ui` | Anything under `apps/podbay/app/`, `packages/ui/` or a module's `app/` |
| `podbay-cloudflare` | Anything that relies on how Cloudflare behaves (hard rule 8) |
| `podbay-testing` | You write, change or debug a test |

Subagents in `.claude/agents/` give a second, independent read. None of them edits; each reports, and the report is checked before it is passed on.

| Subagent | It |
|---|---|
| `security-reviewer` | Reads a change against the trust boundaries and reports findings |
| `cloudflare-fact-checker` | Checks statements about Cloudflare against the platform's current documentation |
| `verifier` | Runs the checks and tests and reports exactly what happened |
| `decision-researcher` | Researches a question from primary sources before an ADR |

Where the project is going is [docs/roadmap.md](docs/roadmap.md). A decision is an ADR in [docs/adr/](docs/adr/README.md): proposed by whoever needs it, accepted only by the project lead, never edited afterwards. The rules in `.claude/rules/` load themselves by path and say which skill a file needs. `pnpm static guidance` holds all of this to its own rules.

## When unsure

Read [docs/adr/README.md](docs/adr/README.md) and [docs/engineering-rules.md](docs/engineering-rules.md). If a rule seems wrong, raise it (rule id, need, proposal) and change the rule together with its check; never skip it silently.
