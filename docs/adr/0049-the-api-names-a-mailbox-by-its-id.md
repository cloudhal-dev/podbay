# ADR-0049: The API names a mailbox by its id, and no address or word of mail is in a request's URL (amends ADR-0036, decision 13, and ADR-0029, decision 4)

- Status: **Accepted**
- Date: 2026-12-28
- Decided by: Halil (@madraka), project lead, on 2026-12-28, as proposed ("Accept as proposed", in the session where this record was written)
- Proposed by: the coding agent, for issue [#234](https://github.com/cloudhal-dev/podbay/issues/234). The project lead asked for this record on 2026-12-28, after the logs of the live instance were read.
- Amends: [ADR-0036](0036-a-mailbox-answers-to-more-than-one-address.md), decision 13 ("The path keeps the own address"), which says itself that it follows once mailboxes are named by an opaque id, and [ADR-0029](0029-where-mail-rests-and-how-storage-is-named.md), decision 4, where it says that `/agents/<agent>/<address>` takes the address in its path. Both are accepted and are not edited; everything else of them stands.
- Sources: read on 2026-12-28 on `main` at 13643ce, on the live instance, and in the platform's current pages, listed at the end. The platform facts are proposed for the [ledger](../cloudflare/ledger.json) under the ids named here. Nothing of this record is built.

## Context

Rule S7 says that logs carry no body, no subject and no address, only opaque ids. Podbay's own log module keeps to it. The platform does not know the rule:

1. **It adds the request to each line.** The platform's own line for each call was turned off (#258, deployed on 2026-12-28). The line Podbay wrote itself still came with the call's fields: `event.request.url`, `path` and `trigger` ([live check](../live-check.md), section 5). The line that was seen came from inside a mailbox object, where the URL names nobody.
2. **Mail's API has the address in the path**: `/api/v1/mailboxes/<address>/…`, 69 of the routes in the table. Podbay writes lines inside those requests: `bulk.begun`, `bulk.step`, `empty.batch`, and one for each kind of failure. They are expected to carry the address. That was not seen, since it takes a change to a mailbox.
3. **The path is not all of it.** A search sends its words, a sender, a recipient and a subject as `?query=`, `?from=`, `?to=` and `?subject=`, and the completion of an address sends what is being typed as `?q=`. That is worse than the address of one's own mailbox: it is other people's, and the content of mail. An alias that is taken away is named in the path too.
4. **Logs are not the only place.** The analytics of the zone can be filtered by path and by query string, for every request, whatever the Worker logs.

Each mailbox has had an id that says nothing since the index was made: `mailboxes.id`, `mbx_` and a random UUID. Since ADR-0029 it names the mailbox's object and begins its keys in the bucket. Only the API and the app's own pages still use the address.

## Options

| | Option | For | Against |
|---|---|---|---|
| A | Leave it, and say so | No work | S7 does not hold, and a self-hoster's logs fill with addresses and searches |
| B | Switch the Worker's logs off | One line of configuration | An operator sees no failure at all |
| C | Write each line through a call of the Worker to itself, whose event names a method and no URL | One place; the API stays | A call for each line. A line the platform writes for an uncaught failure still has the URL, and so has the zone. Not tried |
| D | Have the platform take query strings out of its logs (`redact_query_string`) | One line of configuration; covers searches in the Worker's logs | Leaves the path, and leaves the zone |
| E | **The URL names a mailbox by its id, and words and addresses travel in the body**, with D beside it | True at the source, wherever a URL is written down; no migration, since the id is the key of its table | The largest change: the contract, the app and most tests |

## Decision

Option E, with D. Every point was proposed; the questions below were the lead's.

**The API**

1. **`:mailboxId` is the mailbox's id**, `mbx_…`, in every route under `/api/v1/mailboxes/` and `/api/v1/registry/mailboxes/`. The guard reads it by its exact shape, looks the row up by it, and decides as today, by membership and right. An id is a name and not a secret: whoever knows one and is no member gets the same 404 as for an id that does not exist.
2. **An address in that place is not found (404)**, own or alias. A mailbox has one name in a URL. There is no time in which both work (question 2).
3. **Answers say both.** `id` becomes the id; the address stays in `email`. The lists of the administration area and of a person's mailboxes, which give only the address today, gain `id`.
4. **No address and no word of mail is in a URL.** A search and the completion of an address become `POST` with the same fields in the body, with the same right and the same limits. Taking an alias away is `DELETE …/addresses` with the alias in the body, as a blocked sender is unblocked today.
5. **The assistant's path is `/agents/email-agent/<id>`.** The object behind it is still reached from the row, as ADR-0029 decided.
6. **MCP does not change.** Its tools take the address as an argument, in the body of `POST /mcp`, where a model and its person can read it. A key keeps naming its mailboxes by address in its answers.

**The app**

7. **The app's own pages use the id too**: `/mailbox/<id>/…`, `/members/<id>`, `/admin/mailboxes/<id>` (question 1). They reach no Worker, but the zone counts them by path. The address is shown on the page and in the tab's title, as today.
8. **A saved link still opens.** A page address with an address in it is looked up in the lists the person already has and is replaced by the one with the id; when nothing matches, it says what it says today for a mailbox that is not there.
9. **What the browser keeps under the address** (past searches, folded labels, what was told of unsent mail) is moved to the id when the mailbox is first opened, and the old entry is removed.

**The configuration**

10. **`observability.redact_query_string` is `true`**, and `pnpm static outward` holds it, beside `invocation_logs: false`. With decision 4 nothing should be left for it to remove; it is there for the parameter somebody adds later. It needs none of the other decisions and can be built first.

**Questions for the lead**

- **Q1. Do the app's own pages use the id as well (decision 7)?** (a) **Recommended:** yes: one name everywhere, and the zone's analytics hold no address. The price is a page address nobody can read. (b) Only the API; a person keeps `/mailbox/test1@…` in the address bar. *Answered on 2026-12-28: as recommended, (a), yes.*
- **Q2. Does the API take the address for a while as well?** (a) **Recommended:** no. Nothing is released and only test accounts use an instance; a tab that is open while the new version is deployed can neither read nor save until it is reloaded, so what was written in it since the last save has to be copied out first. (b) Yes, for one release: no tab breaks, and there are two names to test and to take out again. *Answered on 2026-12-28: as recommended, (a), no.*
- **Q3. Do searches move to the body (decision 4), or is `redact_query_string` enough?** (a) **Recommended:** they move. The setting covers the Worker's logs and traces only: the zone's analytics keep the query string, and an installer can leave the setting out. (b) The setting is enough: two routes fewer change. *Answered on 2026-12-28: as recommended, (a), they move.*

## Security: the boundaries it touches

| Boundary | What could go wrong | What holds it | Proof to build |
|---|---|---|---|
| B4: per-mailbox authorisation | The guard finds another mailbox, or tells who exists | The id is looked up and never used as it came; the membership is asked in the same query; no route's right changes | For each kind of route: a member, a person without a membership, an id that does not exist and something that is not an id; the last three get answers equal byte for byte. An address, own or alias, is 404 for a member |
| B3: requests that change nothing become `POST` | A page of another origin makes a person's browser search | The origin check covers every `POST` | A search from another origin is refused |
| B5: the assistant's connection | The path names another object | The object is still named from the row | An id without the right to write is refused; an address reaches nothing |
| B1: logs | A URL gets an address again later | Decision 4 has a check of its own | The browser tests, which already see every request, fail when a request to the API has an `@` or the test's search words in its URL. A static check refuses a route whose path takes an address |

## What this does not do

- **Mail that arrives.** The event of the `email` handler holds the sender and the recipient (`mailFrom` and `rcptTo` in the runtime's types), so a line written in that handler, or a failure it throws, is expected to carry both. No name in the API changes that. It has to be seen on the live instance first; then option C, or writing those lines from the mailbox object, is the way to try. It needs an issue of its own, and S7 is not whole on the platform until it is closed.
- **The words of a search in the app's own page** (`/mailbox/<id>/search?q=…`) stay in the address bar, so that Back, a reload and a second tab work. No Worker runs for a page, but a reload, or the page opened in a second tab, puts the words into the query string the zone's analytics keep. Taking them out of the page's address is a change to how the search screen works and is not decided here.
- **The assistant of a mailbox made before ADR-0029** is an object named by the address, and the agents SDK passes that name in the inner URL. Such mailboxes exist only on development instances.
- **What is already in the logs** stays until the platform drops it.
- It does not let a mailbox's own address be changed. It takes away one of the reasons why it cannot.

## Cost and order

- No migration of the index or of a mailbox, no new binding, no new dependency. One lookup by the primary key takes the place of one by a unique column.
- 78 test files name `mailboxes/`, in 235 lines. Many make their mailbox with the helper `createMailbox`, whose answer would hold the id.
- The app is at 98 percent of its size budget; decisions 8 and 9 add a little to it.
- Order: decision 10; then the Worker, the app and their tests in one change, because neither works without the other; then the live check of #234, with a session that reads, searches, moves and deletes test mail.
- To take it back is the same change again, in the other direction. Nothing that is stored on the server depends on it.

## Sources

- The live instance, version `4aa03b33`, its Workers Logs on 2026-12-28: [live check](../live-check.md), section 5.
- `https://developers.cloudflare.com/workers/observability/logs/workers-logs/`, page of 2026-12-22: "`redact_query_string`: Removes query strings from request URLs in both logs and traces. Defaults to `false`" (proposed as `wrangler.observability.redact_query_string`), and "`request.url`: the request URL, including any query string, after redaction" (`runtime.invocation_logs.contents`). The installed Wrangler, 4.177.0, has the setting in its schema.
- `https://developers.cloudflare.com/workers/runtime-apis/handlers/tail/`, page of 2026-06-15: which parts of a URL are taken for ids and replaced. By those rules `mbx_` and a UUID is neither a hex id nor a base-64 one, so it is expected to stay readable in a log line, as S7 allows.
- `https://developers.cloudflare.com/analytics/account-and-zone-analytics/zone-analytics/`, page of 2026-10-02: "Path" and "Query string" are among the filters (proposed as `runtime.zone_analytics.url`).
- `worker-configuration.d.ts`: `TraceItemEmailEventInfo` and `TraceItemJsRpcEventInfo`. What a line written in the `email` handler carries **needs verification**.
- `packages/auth/route-table.ts`, `packages/auth/middleware.ts`, `packages/auth/store.ts`, `modules/mail/worker/routes/mailboxes.ts` and `addresses.ts`, `modules/mail/worker/router.ts`, `modules/mail/app/services/api.ts`, `apps/podbay/workers/app.ts`.
