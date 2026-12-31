# The live check on cloudhal.dev

The first time Podbay runs on Cloudflare's network, with real mail in and out. Everything before this was proven in the local runtime; this page is the plan for proving it on the platform, and the record of what was found. It answers [#27](https://github.com/cloudhal-dev/podbay/issues/27) and the parts of [#28](https://github.com/cloudhal-dev/podbay/issues/28) and [#33](https://github.com/cloudhal-dev/podbay/issues/33) that only a real account can answer. It is not the release: the release waits for the full audit ([#22](https://github.com/cloudhal-dev/podbay/issues/22)).

## 1. What was decided (the project lead, 2026-12-01)

| Question | Decision | Why |
|---|---|---|
| Where it is served | `https://mail.cloudhal.dev` | [ADR-0003](adr/0003-project-home-on-cloudhal-dev.md): no running instance under `cloudhal.com`, whose mail and sessions are the company's |
| Its addresses | `@cloudhal.dev` | The project's test mail domain (ADR-0003, decision 2). `cloudhal.dev` receives no mail today (a null MX) |
| Which account | The account that holds the `cloudhal.dev` zone, narrowed | Email Routing is set up for "a domain from your Cloudflare account", a Custom Domain cannot be on "a zone you do not own", and giving a subdomain its own zone in another account is Enterprise only (`plan.email_routing.zone_in_account`, `plan.dns.subdomain_setup_enterprise` in the [ledger](cloudflare/ledger.json)). #27's separate throwaway account does not fit this domain, so #27 is amended |
| The plan | Workers Paid, already on the account | Sending to any outside recipient needs it (`plan.email_sending.workers_paid`) |
| Who uses it | The team, with test accounts, until the audit | Nobody relies on it; a finding of the audit touches no one's real mail |
| What is switched on | The assistant and MCP stay off (`AGENT_ENABLED`, `MCP_ENABLED` `"false"`) | [#26](https://github.com/cloudhal-dev/podbay/issues/26) is its own step, later |
| Where the data rests | `none` (`DATA_PLACE`), chosen by Claude when the lead left it to Claude | A test instance; which plan `eu` or `us` needs is not stated in a page Podbay has read, and the pages disagree on whether a D1 database's place holds ([ADR-0029](adr/0029-where-mail-rests-and-how-storage-is-named.md)). It cannot be changed afterwards: moving is an export into a new instance |
| The test addresses | `test1@`, `test2@` and `test3@cloudhal.dev`; notices leave from `notice@cloudhal.dev`, which is no mailbox's | Neutral names, changed in the configuration before step 7 if the team wants others |

**How the account is narrowed:** routing rules for the listed addresses only, never a catch-all; `EMAIL_ADDRESSES` lists the same addresses, so no other mailbox can be made; `workers_dev` and `preview_urls` off, so the Worker answers only on its own hostname; the commands run under the lead's own Wrangler login (an OAuth login to the one account, with Wrangler's usual scopes; a token made for this alone was planned and not made, see section 5); the resources carry names of their own (`podbay-cloudhal-dev`), apart from the account's other services; nothing in the Worker holds an account credential (rule S14).


## 2. Who does what

- **The lead** signs in to Cloudflare and runs `wrangler login`, in their own browser and terminal. Nobody else types a Cloudflare password, a token or a payment detail.
- **Claude** prepares every change in the repository, runs the commands the lead has agreed to one at a time, drives the dashboard in the lead's Chrome when the lead asks, and writes down what was seen. Every step that changes the account, DNS or mail is said first, with how it is undone, and waits for the lead's yes.
- Secrets (`AUTH_SECRET`, `SETUP_TOKEN`) are generated on the machine and handed to `wrangler secret put` on its standard input. They are never printed, pasted into a chat, or committed.

## 3. The steps

Each step says what it changes and how it is undone. A step that fails stops the plan; what was seen is written in section 5 before anything else is tried.

| # | Step | Changes | Undone by |
|---|---|---|---|
| 1 | **The configuration**, in a pull request: a Wrangler environment `cloudhal-dev` in `wrangler.jsonc` with `DOMAINS`, `EMAIL_ADDRESSES`, `NOTICE_FROM`, `DATA_PLACE`, the resources' names and ids, the route `mail.cloudhal.dev` as a Custom Domain, and `workers_dev` and `preview_urls` false. The build selects it with `CLOUDFLARE_ENV=cloudhal-dev` and writes one flattened `wrangler.json`, which `wrangler deploy` uses as it is (`tooling.vite.cloudflare_env`). Checked offline with `wrangler deploy --dry-run` before anything is made | The repository only | Reverting the pull request |
| 2 | **Look before changing**: the DNS records of `cloudhal.dev` (the null MX, any SPF and DMARC), whether `mail.cloudhal.dev` is free, whether the developer site on `cloudhal.dev` holds sign-in sessions (a running Podbay shares its site, [architecture](architecture.md#6-where-podbay-is-hosted-by-the-project)), and the account's plan | Nothing | — |
| 3 | **The resources**, in the chosen place: the D1 database, the R2 bucket and the queue `podbay-inbound` (`wrangler d1 create`, `wrangler r2 bucket create`, `wrangler queues create`); their ids go into step 1's environment | Three new, empty resources | Deleting them |
| 4 | **The secrets** `AUTH_SECRET` and `SETUP_TOKEN` (`wrangler secret put`, from standard input) | Two secrets on the Worker | `wrangler secret delete` |
| 5 | **The index database's migrations** (`wrangler d1 migrations apply DB --remote`) | The tables of the index | Deleting the database (it holds nothing yet) |
| 6 | **The deploy** of the built Worker. The Durable Object classes are made by their migrations at deployment (`runtime.durable_objects.migrations.at_deploy`); the Custom Domain makes its own DNS record and certificate (`config.routes.custom_domain`). Then `GET https://mail.cloudhal.dev/api/health` answers `ok`, `setUp: false`, the schema and the place | The Worker, its record and certificate for `mail.cloudhal.dev` | `wrangler delete`, which removes the Worker and its Custom Domain |
| 7 | **Mail for the domain.** The null MX is removed (onboarding fails while a non-Cloudflare MX exists, `runtime.email_routing.mx_conflict`); `cloudhal.dev` is onboarded to Email Routing and Email Sending, which add MX, DKIM, SPF where none exists, the `cf-bounce` records and DMARC `p=reject` where none exists (`runtime.email_routing.dns_records`, `runtime.email_sending.dns_records`); one routing rule per listed address sends it to the Worker | The domain's mail records | Removing the rules and the onboarding, and putting the null MX back |
| 8 | **The first owner** through `/setup` with the setup token; the authenticator app; one mailbox per listed address; each team member invited to theirs | Data in the instance | Deleting the mailboxes, or the whole instance by steps 6, 5 and 3 |

## 4. What the check must prove

Each line is done when what was seen is written in section 5 with the date, and, for a fact about the platform, in the [ledger](cloudflare/ledger.json).

**Mail in** (ADR-0015, ADR-0030)
- A message from an outside mailbox arrives at a listed address: the handler stores the original in R2, the queue's consumer files it, and it is in the inbox within seconds. The original downloads byte for byte.
- A message to an unlisted `@cloudhal.dev` address is not delivered to Podbay.
- A message near the size limit, and one with attachments, arrive whole.
- Search finds the arrived message by a word of its text (ADR-0031).

**Mail out** (ADR-0016)
- A message to an outside address leaves through the alarm after the undo window, arrives, and passes SPF, DKIM and DMARC at the receiving end (what its headers say there is recorded).
- A message sent for later leaves at its time, from the alarm of a mailbox nobody has open.
- A reply arrives in the right conversation at the outside mailbox and back.
- The service's own message id, and which delivery, bounce and complaint events the platform documents and actually gives (#33).

**Authentication results** (#28, ADR-0015 decision 19)
- One message sent by hand with a forged `Authentication-Results` field carrying the platform's identifier: what arrives is recorded. The line in the app stays off until this is in the ledger.

**The open app** (ADR-0013, #27)
- A second tab sees new mail without a reload. After the mailbox object has slept, a connection is still found by its tag; how an answered `ping` is billed is read from the account's usage.

**Around it**
- An export of a test mailbox downloads and opens (ADR-0032).
- The size a mailbox reads of itself matches what the dashboard shows for its object (ADR-0040).
- The response headers on `mail.cloudhal.dev` are the generated `_headers` (`pnpm e2e` proves them locally only).
- Nothing in the Worker's logs carries an address, a subject or a body (rule S7).

## 5. What was found

Each entry: the date, the step or line of section 4, what was done, what was seen, and the ledger entry or issue it led to.

**2026-12-01, step 1:** the environment `cloudhal-dev` is in `wrangler.jsonc`. `CLOUDFLARE_ENV=cloudhal-dev pnpm build` wrote a flattened `dist/worker/wrangler.json` with the Worker named `podbay-cloudhal-dev`, `workers_dev` and `preview_urls` false, the Custom Domain `mail.cloudhal.dev`, the variables above, every binding, and both Durable Object migrations, inherited from the top level. `wrangler deploy --dry-run`, without a token and with metrics off, read that file and listed the bindings: 6,934.93 KiB, 1,626.32 KiB compressed. The database's id is still the placeholder until step 3.

**2026-12-01, step 3:** the lead signed in with `wrangler login`; `wrangler whoami` showed one account, the one the lead chose. The account already holds the company's other services, and nothing in it was named `podbay`, so the resources were given names of the instance's own rather than the defaults: the D1 database `podbay-cloudhal-dev`, the R2 bucket `podbay-cloudhal-dev` (storage class Standard, no jurisdiction, as `DATA_PLACE` `none` says) and the queue `podbay-cloudhal-dev-inbound`, all three empty. Their names and the database's id are in the environment. The login is an OAuth login with Wrangler's usual scopes, broader than the token section 1 planned; nothing in the Worker holds it.

**2026-12-01, step 4:** `AUTH_SECRET` (32 random bytes) and `SETUP_TOKEN` (24) were generated on the lead's machine into a file only the lead's user can read, outside the repository, and never printed. They went up with the deploy (`wrangler deploy --secrets-file`); `wrangler secret list` names both as `secret_text`.

**2026-12-01, step 5:** `wrangler d1 migrations apply DB --remote --env cloudhal-dev -c wrangler.jsonc` applied `0001` to `0015` to the empty database. (Run by the database's name against the built configuration, Wrangler did not find it: the command reads the environment from `wrangler.jsonc`, not from the build.)

**2026-12-01, step 6:** `wrangler deploy` uploaded the Worker `podbay-cloudhal-dev` (6,934.93 KiB, 1,626.32 KiB compressed, startup 111 ms) with every binding, and its triggers were the Custom Domain `mail.cloudhal.dev` and the producer and consumer of the inbound queue; no `workers.dev` address was listed. Then:
- `GET /api/health` answered `ok: true`, `setUp: false`, `schema.d1` `0015_mailbox_addresses.sql`, `schema.mailbox` `30_exports`, `place` `unset`: the instance is closed until the first owner.
- About two minutes after the deploy, two requests (the page and health) were answered 500 with a 17-byte plain-text body that was not kept; every request after that, 24 of them over the page, health and sign-in, was 200. Taken to be the Custom Domain still being set up; not confirmed.
- The page's eight headers are exactly the generated `apps/podbay/public/_headers` (content policy, frame and type options, referrer, HSTS, both cross-origin policies, permissions). Health carries the API's policy (`default-src 'none'; frame-ancestors 'none'; sandbox`), `nosniff` and `same-origin` resources.

**2026-12-01, step 7** (in the lead's Chrome, on the dashboard):
- Before: the zone had the null MX, `v=spf1 -all`, the DMARC record, the developer site's Worker on the apex and the Custom Domain `mail.cloudhal.dev`. Email Routing was already enabled for the zone, with its records missing and no rule; its catch-all was `Drop`, disabled.
- The dashboard asked for an apex SPF of `v=spf1 include:_spf.mx.cloudflare.net ~all`. To keep one SPF record (two break SPF), the existing record was edited to exactly that value; the dashboard then took it as its own. It is softer than the `-all` it replaced; the DMARC record's `p=reject` is what receivers act on.
- The null MX was deleted (the first confirmation did not take; the second did), and Email Routing's missing records were added: MX `route1` to `route3.mx.cloudflare.net` (4, 10, 24) and the DKIM record `cf2024-1._domainkey`. The dashboard calls them locked.
- Email Sending was onboarded for the apex: MX, SPF and DKIM under `cf-bounce`, as `runtime.email_sending.dns_records` says. The onboarding listed a DMARC record `v=DMARC1; p=reject;` to add; the existing one was kept and no second record appeared.
- Three routing rules, each `test1@`, `test2@` or `test3@cloudhal.dev` → *Send to a Worker* → `podbay-cloudhal-dev`, all active; the catch-all stays `Drop`, disabled.
- Public DNS (1.1.1.1) afterwards: the three MX, one SPF, the DKIM record, the DMARC record unchanged, and the `cf-bounce` records.
- Found on the way: the account already sends for 14 domains, and its daily sending quota (5,000) is shared by all of them; 174 were used that day before the check. Podbay's own cap for the instance is separate (`0008`).

**2026-12-01, the setup token:** after the first owner was made, the token was printed once in the lead's own session. It still lets whoever holds it issue a recovery link (`POST /api/setup/recovery`); the lead chose to keep it rather than replace it. Replacing it is `wrangler secret put SETUP_TOKEN` with a new value, which ends the old one.

**2026-12-01, step 8:** the lead made the first owner through `/setup` (health then answered `setUp: true` and `place: none`, the place recorded) and the three mailboxes; the index holds one person and the three addresses, and its audit log `setup.owner_created` and three `mailbox.created`.

**2026-12-01, mail in (first look):**
- The lead sent four messages from an outside mailbox to `test1@cloudhal.dev`. Email Routing's activity log shows all four as *Handled* by the Worker within minutes; the instance's queue consumer ran once for each, four to five seconds after the message, and the Worker's logs for the hour show no error (932 events). The lead read them in the app, and allowed pictures from one sender (`mailbox.image_sender_added` in the audit log).
- **Found:** Workers Logs writes an invocation log for every request whose message is the request's URL, and mail's API names a mailbox by its address in the path, so the account's logs carry the test mailboxes' addresses. Podbay's own log module masks them; the platform's line does not. Rule S7 does not hold on Cloudflare's network as it stands: [#234](https://github.com/cloudhal-dev/podbay/issues/234).
- Still to do for "mail in": a message near the size limit and one with files, an unlisted address, the original downloaded byte for byte, and search.
- The observability page also said that volume-based pricing is live from 2026-12-01; usage beyond the plan is billed. Not read further.

**2026-12-01, mail out (first look):** the lead answered one of the arrived messages from `test1@cloudhal.dev` to an outside mailbox. It left through the mailbox's alarm (the instance's send log counts one), and Email Sending's activity log for `cloudhal.dev` shows it *Delivered*. A second message, written new from `test1@cloudhal.dev` to the same outside mailbox, was read there with the receiving service's "show original": delivered 7 seconds after it was written, its `Message-ID` on `cloudhal.dev`, and **SPF PASS** (for the sending service's address), **DKIM PASS for `cloudhal.dev`** and **DMARC PASS** under the zone's strict policy (`adkim=s; aspf=s`), which only an aligned `cloudhal.dev` signature can satisfy. Still to see: an answer's place in the conversation at both ends.

**2026-12-01, authentication results (#28, ADR-0015 decision 19):**
- Port 25 was closed on the machine the check ran from, and a mail service's web page cannot add a header field, so with the lead's yes a temporary Worker (`podbay-forged-header-test`, its send binding limited to `test1@cloudhal.dev`, called once with a random key) sent one raw message from `forged-test@cloudhal.dev`. Its header began with two forged fields: `Authentication-Results: mx.cloudflare.net; spf=pass …; dkim=pass header.d=bank.example; dmarc=pass …` and `Authentication-Results: mx.cloudflare.net 1; arc=pass; dkim=pass …`. The Worker was deleted right after (its address then answered 404) and its key removed. The sending service answered with a `Message-ID` of its own on `cloudhal.dev`, not the one the message carried.
- What arrived (the app's "show original", read in the lead's Chrome): the platform's own `Authentication-Results: mx.cloudflare.net` (dkim=pass, spf=none, dmarc=pass) is the tenth field, after the platform's `Received`, ARC and `Received-SPF` fields; the two forged fields are the eighteenth and nineteenth, after the signatures and `Message-ID`. **The platform does not remove a forged field, and puts its own above it**, so the first field, the only one Podbay keeps, is the platform's. Recorded in the ledger (`runtime.email.authentication_results.forged`).
- Not tried: forged fields from a server outside Cloudflare. Instead, the originals of the five messages that came from an outside mail server were read: each carries one `Authentication-Results` field, the platform's (`dkim=pass`, `dmarc=pass`), as the sixth field, above the sender's own signatures; in the forged message the platform's field is also the sixth, the forged ones the fourteenth and fifteenth (counted in the header the app shows, which leaves out the lines the dialog adds).
- With that, the lead turned on the line that says the platform's statement under "Show original" (`AUTHENTICATION_SHOWN` true).
- On the way: search found the message by a word of its text, and its original opened as text in the app (6 KB).
- After the line was deployed (version `7b505b0f`), "Show original" on the forged message said the platform's results, `dkim=pass, dmarc=pass, spf=none`, and nothing of the forged fields. **Found:** a message from the outside mail server said `spf=none` too, though its sender's domain passed. The platform's field holds two SPF results, `spf=none … smtp.helo=` for the relay's HELO name and then `spf=pass … smtp.mailfrom=` for the envelope sender, and the app gave the first of each method. Since the same day it gives SPF for the envelope sender (`authenticationOf` in `modules/mail/worker/lib/original.ts`); the stored field did not change, so mail already filed is read the new way. After that was deployed (version `bf60e793`), both messages said `spf=pass`.

**2026-12-28, main deployed again** (version `4aa03b33`, commit `13643ce`, whose CI was green; before it `bf60e793`):
- No migration was waiting, and the only change of configuration was `invocation_logs: false`. The page, health and sign-in answered 200 on each of 36 requests. For less than a minute after the deploy some requests were still answered by the version before.
- The storage a mailbox shows (ADR-0047) was read in the lead's Chrome: 1.6 MB in all for `test1@`, 931 kB of it in the bucket and 724 kB in its database. The limit is still the assumed one of Workers Free: no plan is chosen in the administration area.
- **The logs (#234):** the platform's line for each call is gone. Opening a mailbox and its settings left one line, Podbay's own `live.opened`, with ids and no address.
- **Found:** the platform adds the call's own fields to a line Podbay writes: `event.request.url` and `path`, and the `trigger`. In the line that was seen they name the object's inner address, `/live`, and no mailbox. Podbay also writes lines inside requests whose path holds a mailbox's address (`bulk.begun`, `bulk.step`, `empty.batch`, and the lines of failures), and those are expected to carry it. None was made, since it takes a change to a mailbox, so this is not seen yet and #234 stays open.

**2026-12-28, main deployed a third time** (version `f12d3625`, commit `716e4eb`, whose CI was green; before it `4aa03b33`):
- No migration was waiting, and the only change of configuration was `redact_query_string: true`. The page, health and sign-in answered 200 on each of 36 requests over two minutes, and the app that is served is the one that was built.
- The API names a mailbox by its id (ADR-0049). Without a session a mailbox answered 401, and a search without the app's origin 403 on the new route; the first request after the deploy was still answered by the version before.
- Signed in, in the test mailbox: a message was read, found by a search, archived and put back, an address was completed while writing, and a draft was saved, moved to Trash and deleted for good by emptying it. The app's requests that were read (opening the mailbox through a link from before, reading, searching, opening places, emptying Trash) name the mailbox by its id, and the search's words are in no address. A link from before, with the mailbox's address in it, opened under the id; the request for that page itself carries the address, as a saved link must.
- The logs held 25 lines, all of them Podbay's own (`live.opened`, `live.closed`, `live.gone`, `bulk.begun`, `bulk.undone`, `empty.batch`), and each was opened: none holds an address. The three written inside a request to a mailbox (`bulk.begun`, `bulk.undone`, `empty.batch`) carry its URL, with the id in it. This is what #234 asked to see.
- **Not seen:** a query string taken out (`redact_query_string`: no line came from a request that has one) and a line written while mail arrives (#282).
- **Found:** the zone puts the script of its web analytics (`static.cloudflareinsights.com/beacon.min.js`) into Podbay's page. The page's content policy blocks it, so it does not run and sends nothing. Turning it off for the host is a setting of the account.
- **Found:** the home page of an instance with `EMAIL_ADDRESSES` linked to a mailbox by its address, so a link opened in a new tab sent it in a request. It links by the id since the change that wrote this line; the live instance has it since its fourth deployment, below.

**2026-12-29, main deployed a fourth time** (version `c300f4f7`, commit `a19e3e4`, whose CI was green; before it `f12d3625`):
- No migration and no change of configuration: the only change of the app is its home page, which links to a mailbox by its id.
- The page and sign-in answered 200 on each of 14 requests over about a minute, and so did `/api/health`, with the schema the code expects. Without a session a mailbox answered 401.
- The app that is served is the one that was built: the page, and 17 files compared three times. In a first comparison, right after the deploy, one small file (`pictures-BlGZ8sUw.js`) came back different. What came back was not kept, so the cause is not known; it was the same as the built one in the seven readings after that.
- Signed in, the home page showed three links to mailboxes, each with an id and none with an address. The test mailbox opened from its link under its id, and none of the 21 requests the page had made by then has an address in it.

**2026-12-29, main deployed a fifth time** (version `5d934db8`, commit `d182b63`, whose CI was green; before it `c300f4f7`):
- No migration and no change of configuration. The `email` handler writes no log line itself since then (#282): it hands each to the Worker's own entrypoint, as the temporary Worker below did.
- The page, sign-in and `/api/health` answered 200 on each of 14 requests over about a minute, with the schema the code expects; a mailbox without a session answered 401. The page and all 17 files that are served are the ones that were built.
- A message sent from `test1@cloudhal.dev` in the app was in the inbox of `test2@cloudhal.dev` when it was opened less than a minute later. The six lines this version wrote around it (`live.opened`, `live.gone`, `send.left`, `inbound.queued`) were opened: none holds an address, and none was written in the event of the `email` handler.
- **Not seen at this version:** a line of an arrival that fails, which is what the entrypoint is for. The temporary Worker below showed what such a line carries.

**2026-12-29, what a line carries while mail arrives** (#282; with the lead's yes, a temporary Worker `podbay-log-check` with an address of its own, `logcheck@cloudhal.dev`, the log settings of Podbay and the same way of handing a line over; Podbay itself was not changed):
- Two messages were sent to it from `test1@cloudhal.dev` in the app. The second one's subject made the handler throw. Ten lines were written, and each was opened.
- **A line written in the `email` handler** (four of them) carries the recipient and the envelope sender, the sender twice. For mail from Cloudflare's own sending service that sender is a bounce address; for other mail it is the address the sending server gives.
- **A line handed to the Worker's own entrypoint** (four) carries no address: its event is the call's (`jsrpc`), with the name of the method. This is what Podbay does since the change for #282.
- **An error the handler throws** (two) gets a line from the platform, with the error's text and stack and the same two addresses, though invocation logs are off. Podbay throws a fixed text and cannot keep that line from being written: throwing is how the sending server is told to try again.
- The message whose handler threw was tried again after 12 and 67 seconds, and taken once the Worker was changed to accept it.
- The Worker and its routing rule were deleted right after; the rules for `test1`, `test2` and `test3` are as they were. Its lines stay in the account's logs until they expire. The two messages are in the test mailbox's Sent.

**2026-12-31, main deployed a sixth time** (version `726a68e0`, commit `a415055`, whose CI was green; before it `5d934db8`):
- No migration and no change of configuration. What is new is the list of trusted senders (ADR-0035, #54).
- The page, sign-in and `/api/health` answered 200 when each was asked once. Without a session the mailboxes and a mailbox's trusted senders answered 401, and adding one without the app's origin 403. The page names the built files, and all 17 files that are served are the ones that were built.
- Signed in, the settings of `test2@cloudhal.dev` showed the new list, empty, and its request answered 200. Nothing was changed there.
- **Not seen:** trust at work on the platform. No sender was trusted, and no mail was sent for it, so the offer after "Not spam" and a trusted address passing a block of its domain are proven by the tests only.

**2026-12-31, plain `http`** (with the lead's yes, "Always Use HTTPS" was turned on for the zone `cloudhal.dev`):
- Before it, `http://mail.cloudhal.dev` answered 200 with the page itself. Browsers do not ask that way for a name under `.dev`, but another program can.
- After it, `cloudhal.dev`, `mail.cloudhal.dev` and `podbay.cloudhal.dev` each answered 301 to the same address under `https`, path and query kept, and following it ended in 200 after one redirect.
- **Found:** Podbay does not redirect by itself, so an instance under another domain depends on this setting of its zone.

**2026-12-31, main deployed a seventh time** (version `078c9670`, commit `7867bd9`, whose CI was green; before it `726a68e0`):
- No migration and no change of configuration. What is new is dependencies: Hono 5.0.6, on which the guard and every route stand, `ws` 8.23.4 for a published advisory, and the rest of the December round.
- The page, sign-in and `/api/health` answered 200. Without a session the mailboxes answered 401, a route that does not exist 404, and a request to make a mailbox without the app's origin 403. The page is the built one, and all 17 files that are served are the ones that were built.
- Signed in, the folders, the list, the labels and the trusted senders of all three mailboxes answered 200, a mailbox the person is no member of 404, and an inbox opened on the screen without an error. The connection that tells an open tab of news opened for such a mailbox and was refused for one the person is no member of. Nothing was changed there.
- A message sent from `test1@cloudhal.dev` in the app, with the lead's yes, was in the inbox of `test2@cloudhal.dev` about twenty seconds after Send was pressed. Its subject and text, with Turkish letters and an emoji, were read as they were written, its original is kept, it stands in Sent, and nothing was left waiting.
- **Not seen:** mail from outside the instance, and a message with a file, on this version.
- **Found:** two comparisons that asked for many files at once lost connections and named files as different. Asked one after another, every file was equal.

**2026-12-01, step 2, the public part** (public DNS and one request to the developer site's home page, nothing in the account):
- `cloudhal.dev` has a null MX, an SPF record `v=spf1 -all` and a DMARC record `p=reject; sp=reject; adkim=s; aspf=s`.
- Because an SPF record exists, onboarding will not add one: Cloudflare's `include:` is added to it by hand in step 7 (`runtime.email_routing.dns_records`), or the record says no host may send for the apex and receivers reject what Podbay sends. The DMARC record is kept as it is. Its strict alignment means a message passes DMARC only by a DKIM signature of `cloudhal.dev` itself; what the receiving end says is recorded in section 4's "Mail out".
- `mail.cloudhal.dev` has no record, so the Custom Domain can be made.
- The developer site's home page sets no cookie. Whether any page of it holds a sign-in session is still to be asked of whoever runs it.

## 6. When the check is over

The team keeps using the instance with test accounts until the audit. If it is taken down instead, steps 8 to 3 are undone in reverse, and the null MX is put back on `cloudhal.dev`. Either way, [status](status.md) and the [roadmap](roadmap.md) say what was proven on the platform, and #27, #28 and #33 are closed or narrowed by what section 5 records.
