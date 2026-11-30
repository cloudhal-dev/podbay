# ADR-0036: A mailbox answers to more than one address: an alias is a row of the instance, and the platform's routing stays the deployer's

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#53](https://github.com/cloudhal-dev/podbay/issues/53)
- Depends on: [ADR-0029](0029-where-mail-rests-and-how-storage-is-named.md), proposed at the same time for #17 and #95 and accepted with this record on 2026-11-30, which may stop naming the mailbox's Durable Object after its address. Decisions 4 and 13 say what changes with it and what does not.
- Sources: read on 2026-11-30 on `main` at 55dcb3a and listed at the end. The research comment on #53 (2026-11-20) was read first; every platform fact it names was read again today at its source, as `index.md`. The facts this record relies on are proposed for the [ledger](../cloudflare/ledger.json) in the report that comes with it; the ledger itself is not changed here, and a fact not in it yet is marked **needs verification** where it could not be read. Nothing of this record is built.

## Context

Today a mailbox is one address. The [feature matrix](../feature-scope.md#3-feature-matrix) puts two things in phase A that have no code and no decision: a mailbox with aliases, on one domain or several, and the administration of domains. Issue #53 asks for a record that says what an alias is, who gives one, how a domain is added and what may be said about it, how a person writing chooses an address, and that the automatic reply and the rules treat every address of a mailbox as the mailbox.

Both halves cross a trust boundary. An alias is a way to receive someone's mail (B1, B4), and choosing the address a message is from is a way to send as someone (B6).

It is a decision because it adds a table to the index, a column to the mailbox's database, routes other programs call, and changes the sender check that hard rule 4 and rule S8 rest on.

## Findings

### What the code does today

- **One address, three roles.** `mailboxes.address` is unique in the index (`migrations/0002_index.sql`); the mailbox's id is `mbx_…`, but the API names a mailbox by its address (`:mailboxId` in a path is read through `mailboxAddressFor` and looked up in the index, `workers/auth/middleware.ts`), and the mailbox's Durable Object is named after the address stored there (`idFromName(found.row.address)`; the same in `modules/mail/worker/arrival.ts` and `modules/mail/worker/routes/live.ts`).
- **Receiving.** `routeInbound` (`modules/mail/shared/inbound.ts`) folds the envelope recipient to lower case, takes off a `+tag`, checks the optional list `EMAIL_ADDRESSES` and asks the index whether a mailbox has that address (`mailboxExists`, `workers/auth/store.ts`). Anything else is refused with `setReject` before a byte is read. The envelope recipient is not kept: an arrival keeps the envelope sender only.
- **Domains.** `DOMAINS` is a variable of the deployment (`wrangler.jsonc`). A mailbox can be made only at one of its domains (`configuredDomains` and `DOMAIN_NOT_HANDLED` in `modules/mail/worker/routes/mailboxes.ts`), by someone with `instance.manage`. Nothing in Podbay makes a routing rule or onboards a domain, and the Worker holds no account token. The feature scope keeps it so: "Domain setup from inside the app" is out, because "It would need an account token inside the Worker" ([feature scope](../feature-scope.md), section 5).
- **Sending.** `validateSender` (`modules/mail/worker/lib/email-helpers.ts`) refuses a `From` that is not the mailbox's address, at the press, and `leaveOne` (`modules/mail/worker/durableObject/leaving.ts`) asks it again when the message leaves (ADR-0016, decision 15); a refusal there is the reason `sender`. `pnpm static sender` (`scripts/checks/sender.ts`) holds the one path out: one reader of the send binding, one caller of the adapter, one caller of the handover. It does not read the sender check itself.
- **The mailbox's own address elsewhere.** The automatic reply is owed only when the mailbox's address is in To or Cc, and never to the mailbox itself, also under a `+tag` (`replyOwed` in `modules/mail/shared/rules.ts`, ADR-0008). A muted conversation's later mail reaches the Inbox when it was sent to the mailbox directly, its address in To (`addressedDirectly` in `modules/mail/shared/snooze.ts`, ADR-0010, decision 6). An automatic reply leaves from the mailbox's address (`modules/mail/worker/durableObject/auto-reply.ts`).

### The platform, read on 2026-11-30

- **Routing rules.** A rule "pairs an email pattern with a destination — either a verified email address or a Worker"; a catch-all "forwards every email sent to your domain, including misspelled local parts, to a single destination" ([routing rules](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/index.md), updated 2026-11-24). Where the MX records point to the platform and no rule matches, the mail "is rejected with "Address does not exist", and the sender does not retry" ([domains](https://developers.cloudflare.com/email-service/configuration/domains/index.md), 2026-11-17). So **a Podbay row alone never makes an address receive**: the platform must send the address to the Worker first, by a catch-all or a rule for it.
- **The catch-all is for the apex.** "Catch-all rules are only available for the apex domain" ([subdomains](https://developers.cloudflare.com/email-service/configuration/subdomains/index.md), 2026-11-24). The configuration schema of the installed Wrangler (4.168.0) says more: "The zone catch-all also receives mail for every subdomain in the zone that has no literal rule." The two disagree; this record builds for the page, the narrower one.
- **Rules from the deployment.** A top-level `addresses` list in the Wrangler configuration makes a rule for each literal address or the catch-all for `*@domain` (apex only), on `wrangler deploy`; it "applies to every environment of the Worker", and an empty list "removes every Email Routing rule managed by this Worker" (routing rules page; changelog of 2026-09-04). Podbay's `wrangler.jsonc` has no `addresses` today.
- **Subaddressing** is a setting of the zone. With it on, "The `+detail` part does not affect rule matching, but it is preserved in `message.to`" (routing rules page).
- **Limits.** 200 routing rules per domain, 30 domains per zone counting the apex, for routing and sending together ([limits](https://developers.cloudflare.com/email-service/platform/limits/index.md), 2026-11-24).
- **Sending.** "The sender address must belong to an onboarded Email Service domain" ([send bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/index.md), 2026-11-29). "Email Sending treats a subdomain as a separate sending domain" (subdomains page). A send from a domain that is not ready is refused with `E_SENDER_DOMAIN_NOT_AVAILABLE` or `E_SENDER_DOMAIN_NOT_CONFIGURED` ([Workers API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/index.md), 2026-11-24), which ADR-0016 already treats as final.
- **What a Worker can know about a domain without a token:** that mail arrived for an address (so the platform routed it here), and the coded answer to a send. No binding lists the domains of the account, and no page calls either observation a proof.
- **Needs verification:** whether one Worker may be the target of rules in several zones; whether every local part at an onboarded sending domain is taken as a sender (the pages state the condition on the domain, not on the address); the case `message.to` arrives in; whether a catch-all receives `+tag` addresses with subaddressing off.

### The standards

RFC 5322, section 3.6.2: `From` names the author. The platform sets the envelope sender itself and takes no `Sender` field, so the address a person chooses is the `From`, and nothing else carries it. RFC 5233: a `+detail` is the receiving site's convention.

## Options

How an alias receives:

| | Option | For | Against |
|---|---|---|---|
| A | **The deployer sends the domain (a catch-all) or each address (a rule) to the Worker; an alias is Podbay's own row** | No token in the Worker; an alias is added and removed at once; mail for an address that is nobody's is refused by the Worker, as today | With a catch-all every local part reaches the Worker, and Podbay refuses what is not its own. On a subdomain, or without a catch-all, the deployer must add a rule for each alias, and the row alone does nothing |
| B | Every alias is also a rule on the platform, made by Podbay | The platform refuses unknown addresses before the Worker runs | Needs an account token in the instance, which the feature scope rules out, or a redeploy for every alias |

Who gives an alias:

| | Option | For | Against |
|---|---|---|---|
| C | **Someone who manages the instance (`instance.manage`), on a route of the instance, with fresh proof** | An address is the instance's to give, as a mailbox is today; nobody can take `postmaster@` or another person's name for their own mailbox | An owner of a mailbox asks someone else |
| D | An owner of the mailbox (`mailbox.manage`) | Quicker for the owner | An owner could claim any free address of the domain, including ones that read as the organisation's |

How a domain is added:

| | Option | For | Against |
|---|---|---|---|
| E | **`DOMAINS` stays the deployment's configuration** | Nothing in the instance claims what only the platform knows; a new domain needs the deployer anyway (routing and sending are onboarded on the platform) | A redeploy for a new domain |
| F | A table of domains in the index, edited in the administration area | No redeploy | The row says nothing about routing or sending; the screen would invite a claim it cannot hold |

## Decision

Options A, C and E, each as a recommendation the lead answers below. Everything here is proposed.

1. **An alias is a second address of one mailbox.** Mail sent to it is filed in that mailbox, and the mailbox may write from it. It has no members, no folders and no settings of its own: everything else is the mailbox's.
2. **The index holds every address of every mailbox in one table**, `mailbox_addresses`: `address` (primary key), `mailbox_id` (refers to `mailboxes`, `on delete cascade`), `own` (1 for the mailbox's own address, 0 for an alias), `created_at`, `created_by`. The migration copies each mailbox's own address into it, and making a mailbox writes both rows in one batch. Because the address is the primary key, **an address is never two mailboxes'**, whether it is someone's own address or an alias, and making a mailbox at an address that is an alias fails the same way.
3. **What an alias may be.** It passes `mailboxAddressFor` unchanged (lower case, no `+`, the shapes that function takes today), its domain is one of `DOMAINS`, it is on `EMAIL_ADDRESSES` when that list is set, and it is not an address of any mailbox. A mailbox has at most 20 aliases, well under the platform's 200 rules for a domain.
4. **Receiving.** `routeInbound` asks `mailbox_addresses` instead of `mailboxes.address`; a `+tag` of an alias is the alias, as for the own address. The message is filed in the mailbox the row names, and the Durable Object is found from that mailbox's own address, read from the index, as today: an alias never names an object and never appears in an R2 key. **While the object is named by the own address (until ADR-0029 says otherwise), the own address can neither be removed nor changed, and no alias can take its place.**
5. **A message says which address it came to.** One migration of the mailbox's database adds `emails.delivered_to`: the envelope recipient as `routeInbound` read it (lower case, without its tag), written when the message is filed and only for mail that arrives. The app shows "Sent to {address}" in a message's details when it is not the mailbox's own address. The original keeps the rest, the tag included.
6. **Removing an alias loses no mail.** It deletes the row and nothing else: what arrived through it stays where it is, and keeps its `delivered_to`. Mail sent to it afterwards is refused by the Worker as for any unknown address, and a message on its way through arrival when the row goes was routed already and is filed. A waiting message whose `From` is the removed alias does not leave: at leaving it is refused with the reason `sender`, which ADR-0016 already has, and comes back to Drafts with its words.
7. **Who gives and takes an alias:** someone who manages the instance, on routes of the instance, with fresh proof, and each change is a line of the audit record that the mailbox's owners read. Every member of the mailbox sees its addresses (they choose among them when they write). Giving an address is like making a mailbox, which is `instance.manage` today: it reaches no mail and no storage of the mailbox, so it is not a second exception to hard rule 3.
8. **Choosing the address a message is from.** When a mailbox has more than one address, the compose form has a "From" menu of its addresses, and only those. A new message starts from the own address; an answer starts from the address the answered message came to (`delivered_to`) when that is still one of the mailbox's, and from the own address otherwise; a draft keeps what it was saved with. The request carries the address in `from`, as it can today.
9. **The sender check reads the index.** `validateSender` takes the mailbox's addresses instead of the one address and refuses any `From` that is not among them, at the press and again at leaving (ADR-0016, decision 15). The list is read from `mailbox_addresses` each time and never taken from the request. The name beside it is the mailbox's, as today.
10. **The automatic reply and the rules treat every address as the mailbox.** A reply is owed when any of the mailbox's addresses is in To or Cc; it is never sent to any of them, also under a `+tag`; it leaves from the address the message came to. Mute's "sent directly" (ADR-0010, decision 6) is any of its addresses in To. Filters are unchanged: their recipient condition already reads To and Cc as text. The addresses are handed to the mailbox object with the arrival, from the index, so the object reads nothing of them from a message.
11. **Domains stay the deployment's.** `DOMAINS` remains the list of domains this instance takes mail for. Adding one is the deployer's: onboard it for routing and for sending on the platform, point a catch-all (apex) or a rule for each address at the Worker, add it to `DOMAINS` and deploy. The setup guide and the installer (#44) say so.
12. **What may be said about an address and a domain.** The administration area shows, for each address, what the instance was told and what it has seen, and nothing more: "configured" (its domain is in `DOMAINS`), "mail last arrived {date}", "last message left from it {date}", and "the sending service refused it on {date}: {reason}" from the service's code. It never says that an address or a domain "works", is "verified" or is "owned": a row proves none of that. When an alias has never received anything the screen says that mail reaches it only once the platform sends it to Podbay, by a catch-all of the domain or a rule for the address.
13. **The path keeps the own address.** The API names a mailbox by its own address, as today; an alias in a path is not found (404), so a mailbox keeps one name everywhere. When ADR-0029 names mailboxes by an opaque id, this decision follows it and nothing else here changes, except that decision 4's limit on the own address can then be lifted by a later record.

### Questions for the lead

1. **How does an alias receive?** (a) **Recommended:** Podbay's own row, with the deployer's catch-all or rule (option A). (b) A platform rule made by Podbay, which needs a token in the instance (option B, against the feature scope). *Answered on 2026-11-30: as recommended, (a), option A.*
2. **Who gives an alias?** (a) **Recommended:** whoever manages the instance, with fresh proof, recorded for the mailbox's owners (option C). (b) An owner of the mailbox (option D). (c) Both: a manager gives, an owner may also take one away. *Answered on 2026-11-30: as recommended, (a), option C.*
3. **May an address taken from one mailbox be given to another at once?** Mail sent later to an old address of a team then reaches another team. (a) **Recommended:** yes, by a manager with fresh proof, and the record says it was another mailbox's. (b) Only after 30 days. *Answered on 2026-11-30: as recommended, (a), yes.*
4. **How is a domain added?** (a) **Recommended:** `DOMAINS` stays the deployment's (option E). (b) A table of domains in the index (option F). *Answered on 2026-11-30: as recommended, (a), option E.*
5. **Does an answer start from the address it answers?** (a) **Recommended:** yes (decision 8). (b) Always from the own address, and the person changes it. *Answered on 2026-11-30: as recommended, (a), yes.*

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B1: inbound mail | A stranger: the envelope recipient, its case and its tag, and every header | Routing reads the envelope recipient through `mailboxAddressFor` and `mailbox_addresses` only (decision 4); `delivered_to` is written from that result, never from a header (decision 5) | In the Workers runtime: mail to an alias, in capitals and with a `+tag`, is filed in its mailbox with `delivered_to` set to the alias; a `To` header naming an alias of another mailbox moves nothing; mail to a removed alias is refused and nothing is stored; an envelope recipient that is an alias of mailbox A never reaches mailbox B's object. Each fails with its control taken out |
| B4: per-mailbox authorisation | A member of one mailbox, or a manager of the instance | The primary key of `mailbox_addresses` (decision 2); the routes need `instance.manage` and fresh proof (decision 7); the path names the own address only (decision 13) | An alias that is another mailbox's address, own or alias, is refused, and so is making a mailbox at an alias; a mailbox owner, a sender and a reader are refused the routes; a request without fresh proof is refused; an alias in a mailbox path is 404 for a member; adding an alias gives the manager no membership |
| B6: the outbound sender | A member who sends, or a program with a session: `from` | `validateSender` with the list from the index, at the press and at leaving (decision 9) | With the send binding of the tests: a `From` that is another mailbox's address or alias is refused at the press and nothing is stored; a waiting message whose alias is removed before it leaves is refused at leaving with `sender` and the binding is never called; with a valid alias the binding is handed exactly that `From`; an automatic reply leaves from the address the message came to and never answers an address of the mailbox. `pnpm static sender` is unchanged and still passes |
| B5: the assistant and MCP | A hostile message, through a model | The assistant and MCP cannot send; their drafts keep the own address | A draft made by a tool has the own address as `From`, and a tool call naming an alias is refused |

What an alias can still do: it receives whatever the platform sends to it. With a catch-all, mail for addresses nobody owns still reaches the Worker and is refused there, as today.

## Persisted formats, routes and names (rule D12)

- The index table `mailbox_addresses` (one migration of D1, the next free number at build time; today's last is `0010_manager_changes_seen.sql`), filled from `mailboxes.address` by the same migration. `mailboxes.address` stays and stays the own address.
- The column `emails.delivered_to` (one migration of the mailbox's database, the next free number at build time; today's last is `22_recipient_names`).
- Routes of the instance: `GET`, `POST` and `DELETE` of a mailbox's addresses, each in the route table with `instance.manage`, the two writes with `fresh: true`; and the addresses in the answer of a mailbox to its members. The exact paths are named when built.
- The audit actions for an address given and taken.
- Nothing changes in `wrangler.jsonc`: no binding, no `addresses` list.

## What is not decided here

- Changing or removing a mailbox's own address, and promoting an alias: after ADR-0029.
- A domain added from inside the app, and anything that needs an account token.
- An address that delivers to several mailboxes (a group), and forwarding.
- A filter condition on the address a message came to.
- Reserved local parts (`postmaster`, `abuse`) and who receives them.
- Sending from an address of another domain that the platform has not onboarded for sending: the service refuses it, and the person reads the reason.

## Consequences

- `routeInbound`, `validateSender`, `replyOwed`, `addressedDirectly`, the automatic reply and `leaveOne` take a list of addresses instead of one. Each keeps its tests and gains the attacks above.
- The setup guide says how a domain and an alias are routed, and that a subdomain takes a rule for each address.
- The work comes in the usual order: the migration and the routes with tests in the Workers runtime; routing and `delivered_to`; the sender check; the reply and mute; the administration screen and the From menu; a browser test; the documents and the ledger.

## Triggers

Look again when one of these is true:

- ADR-0029 is accepted: decisions 4 and 13.
- The platform documents a binding or a token-free call that lists or makes routing rules, or a catch-all for a subdomain (the installed Wrangler schema already says one exists).
- A live check answers one of the facts marked **needs verification**.
- An alias is found to have received another mailbox's mail, or a message left from an address that was not its mailbox's.

## Sources

- Issue [#53](https://github.com/cloudhal-dev/podbay/issues/53) and its research comment of 2026-11-20.
- Platform pages read on 2026-11-30 as `index.md`: [routing rules](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/index.md) (2026-11-24), [subdomains](https://developers.cloudflare.com/email-service/configuration/subdomains/index.md) (2026-11-24), [domains](https://developers.cloudflare.com/email-service/configuration/domains/index.md) (2026-11-17), [limits](https://developers.cloudflare.com/email-service/platform/limits/index.md) (2026-11-24), [send bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/index.md) (2026-11-29), [Workers API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/index.md) (2026-11-24), [email handler](https://developers.cloudflare.com/email-service/api/route-emails/email-handler/index.md) (2026-11-17); the changelog post [Manage Email Routing rules with Wrangler](https://developers.cloudflare.com/changelog/post/2026-09-04-email-routing-rules-wrangler/) (2026-09-04); the configuration schema of the installed Wrangler 4.168.0 (`node_modules/wrangler/config-schema.json`, `addresses`).
- The ledger: `runtime.email.message.to`, `runtime.email.message.setReject`, `wrangler.send_email`, `runtime.send_email.error_codes`.
- RFC 5322, section 3.6.2; RFC 5233; RFC 5321, sections 2.4 and 4.1.2.
- The repository at 55dcb3a: `modules/mail/shared/inbound.ts`, `modules/mail/worker/arrival.ts`, `workers/auth/middleware.ts`, `workers/auth/store.ts`, `workers/auth/route-table.ts`, `migrations/0002_index.sql`, `modules/mail/worker/routes/mailboxes.ts`, `modules/mail/worker/lib/email-helpers.ts`, `modules/mail/worker/durableObject/leaving.ts`, `modules/mail/worker/durableObject/auto-reply.ts`, `modules/mail/shared/rules.ts`, `modules/mail/shared/snooze.ts`, `scripts/checks/sender.ts`, `wrangler.jsonc`.
- [ADR-0008](0008-rules-for-incoming-mail.md), [ADR-0010](0010-snooze-and-mute.md), [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md), [ADR-0024](0024-a-recipients-name-beside-the-address.md).
