---
name: podbay-testing
description: How Podbay is tested - the three tiers (unit in Node, handlers in the real Workers runtime, the built app in a real browser), which tier proves what, the helpers that exist, and the rules a test must keep. Use it whenever you write, change, debug or review a test, add code that needs one, see a failing or flaky test, or need to drive the app in a browser or deliver a test message.
---

# Testing Podbay

A rule without an automated check is not a rule. Tests here are the checks: they are written as statements of the rule, and they are trusted, so they must not lie.

## 1. The tiers

| Tier | Where | Runs in | Use it for | Command |
|---|---|---|---|---|
| 0 | `test/unit/` | Node (Vitest) | Pure functions, tables and lists that must not drift, the mail renderer (jsdom), the static checks | `pnpm test` |
| 3 | `test/workerd/`, `test/workerd-agent/` | The real Workers runtime, every binding local | Routes, the guard, sign-in, D1 and Durable Object behaviour, headers, anything about who may do what | `pnpm test:workerd` (four files at a time; `pnpm test:workerd labels` runs only the files whose name holds "labels") |
| 6 | `apps/podbay/test/e2e/` | The built app in the installed Chrome; in CI the policy and mail-frame specs also in Firefox and WebKit (`SECOND_ENGINE_SPECS` in `apps/podbay/test/e2e/engines.ts`, `PODBAY_E2E_ENGINE`) | What only a browser can show: content policies, the mail frame, downloads, WebAuthn, whole journeys. A test that uses the Chrome DevTools Protocol skips itself outside Chromium, with its reason | `pnpm e2e` |

Put a test in the lowest tier that can prove the rule. A rule about access is proven at tier 3 even when a tier 6 journey also passes through it.

## 2. What exists already

**Tier 3, `test/workerd/helpers.ts`:** `migrate`, `setupOwner`, `seedUser`, `seedMembership`, `signIn`, `request` (sends the app's own `Origin`), `createMailbox`, `byId` (a mailbox is named by its id in a path, ADR-0049: write `{desk@example.com}` in the path and `request` and `Browser` put its id there), `asked` (what was a query, as a body), `mime` and `inbound` (a message for the `email` handler; with `headers: "from-raw"` it is handed the message's own header fields, as the platform hands them, so a test that a header decides nothing can fail; `headerFields` gives them), `ageSessions` (make a session old instead of waiting), and `Browser`: a cookie-keeping client with a client address of its own, so the per-address sign-in limits do not couple tests. `enableApp`, `registerPasskey` and `passkeySignIn` do the second step and passkeys as a person's devices do. Owners and administrators must have the authenticator app (ADR-0041): `signIn` and `Browser.signIn` sign one whose app was never set up in as one who passed it (its flag off for the password step, on after), so a test about something else spends no codes; a test about the rule uses `signInAsIs` or `Browser.signInAsIs`, which sign the account in as it is. `test/workerd/reset.test.ts` calls the Worker's `fetch` with an environment of its own (a send binding of the tests and `NOTICE_FROM`) and waits for what it left to `ctx.waitUntil`. `test/workerd/sending-helpers.ts` has a send binding of the tests (`fakeSender`) and `letLeave`, which runs the mailbox's alarm until nothing is due; `test/workerd/rules-helpers.ts` has one mailbox with an owner, a sender, a reader and two people without a membership, `deliver` with an envelope sender of the test's choosing, and `audited`. `test/workerd/bulk-helpers.ts` gives each test a mailbox of its own with mail put straight into its database (`seed`), its state read back as one line a message, files and originals in the bucket (`withFiles`, `inBucket`), and the calls of a deed (`ask`, `step`, `back`); a deed's page is "left" by ageing its `stepped_at`, and the alarm is run by hand (`wakeNow` in `sending-helpers.ts`).

**Doubles, `test/helpers/`:** `authenticator.ts` (a software passkey that makes real attestations and signatures, and `totpCode`), `fake-ai.ts` (the model; no test ever calls a real one).

**Tier 6, `apps/podbay/test/e2e/fixtures.ts`:** the `app` fixture gives a page that is watched from outside. `app.signIn()` uses the run's one session; `app.deliver(mime(...))` delivers a message; `app.openMessage(subject)` returns the mail frame; `app.account.mailboxId` and `idOf(address)` name a mailbox in a path; `app.contacted()` is every host the browser tried to reach; every test fails when the app asked its own API for a URL with an address or a search in it; `app.seen()` and `app.frameViolations(frame)` are policy violations and messages; `app.watch` has dialogs, new windows and errors. A hook without a page (`beforeAll`) uses the module's own helpers: `runAccount()` (the run's account), `deliverToRun(raw)`, `asOwner(path, method, body)` (a request with the shared session, renewed when old) and `RUN_STATE` (the state directory). The run's owner has the authenticator app, turned on by the global setup (ADR-0041): the shared session signs in with its codes, `ownerSignsIn(page)` signs the owner in through the page with the next unused code (`runAppCode`, one ledger for the run's workers, since a code is used once), and `ownerCookie()` is the shared session for a request from Node. A test file never names `.e2e/` itself (#63; `test/unit/e2e-files.test.ts`). `scripts/e2e-server.ts` builds the app and serves it on a throwaway instance with secrets of its own.

## 3. Rules for a test

1. **Name it as the rule**, in plain words: "a reader sees the members and changes nothing". A person reading only the test names should learn what the product promises.
2. **Test the refusal.** For every allowed case there is a refused one: without a session, as a non-member, from another origin, with a stale session, with a used token.
3. **It must be able to fail.** Take the control out once and watch the test fail. A test that cannot fail is worse than none.
4. **Uniform answers are asserted as equal**: an unknown, a used and an expired token give byte-identical answers.
5. **Pinned lists change on purpose.** The public routes, the routes that need fresh proof, the MCP tools and the sandbox tokens are written out in tests. When one fails, decide whether the list should change; do not edit it to match.
6. **No secret is asserted, printed or stored.** Assert that a token is absent from the database, not what it is.
7. **Nothing leaves the machine**: no model, no real mail, no network. In the browser, `app.contacted()` must stay empty unless the test is about a request the reader allowed.
8. **Do not wait for time.** Age the data (`ageSessions`), or drop the cached copy of a session (`browser.forget("session_data")`).
9. **A test does not depend on the developer's machine.** Feature flags and secrets are stated by the test configuration, never taken from `.dev.vars`.

## 4. Things that will surprise you

- **Sign-in is limited per client address** (ten a minute). At tier 3 give each test its own `Browser`; at tier 6 every test, and every context it opens, already sends an address of its own (`clientAddress` in `apps/podbay/test/e2e/session.ts`, given by the fixtures); still use `app.signIn()`, and sign in through the page only in a test about signing in. A request a test makes from Node with `fetch` has no such address, and shares one with the run's shared session.
- **A session is fresh for ten minutes**, and a route that needs fresh proof refuses an older one. The run's shared session is made again once it is five minutes old (`apps/podbay/test/e2e/session.ts`), so `app.signIn()` gives a session fresh through any test, however long the run; `test/unit/e2e-session.test.ts` holds the arithmetic, and a test that needs longer than `LONGEST_TEST_SECONDS` fails there first.
- **The session is cached in a cookie for a minute.** A route marked fresh reads the database; other routes may still see the cached copy.
- **The mail frame runs in a process of its own in Chrome.** Requests from inside it can be invisible to the browser's request events, so "nothing left" is asked of the proxy (`app.contacted()`), never of `page.on("request")`.
- **The browser tests need `openssl` on the machine** (OpenSSL, or the LibreSSL macOS has). The proxy makes a certificate for the run with it, into `.e2e/`, and says so in one sentence when it is missing. A test that needs a remote picture to arrive (late, say) asks the proxy to answer one `.test` host (`POST /__answer`, see `apps/podbay/test/e2e/proxy.ts`) and accepts that certificate in its own `test.use({ ignoreHTTPSErrors: true })`; nothing else is answered, and at the next test the answer is forgotten and the tunnels the browser kept open are closed. The fixture's `context.route` has not been seen to see the frame's requests (0 of 23), but nothing promises it never will: such a test also lets its host through the route (`throughProxy` in `apps/podbay/test/e2e/frame-size.spec.ts`), so the proxy answers whoever sees the request first.
- **A cross-origin frame out of view may never be laid out.** Chrome holds back drawing a frame it does not show, and then nothing in it that waits for a layout reports, whether it may run or not (a script that posts at once still posts). A test that builds a frame by hand puts it in view (`policy.spec.ts`), or a check that nothing comes proves nothing. Wait for what must come (poll up to a bound); a fixed wait is only for proving that nothing comes, and it is longer than what does come took.
- **The frame element is replaced when its document changes.** Use locators (`page.frameLocator(...)`), which follow it; a handle goes stale.
- **While the sanitiser parses a hostile message the page reports two kinds of policy violation** (an event handler attribute, a `<base>`). Nothing ran; the hostile-mail tests accept exactly those two.
- **Development mode serves no content policy.** Anything about a policy is tested on the built app.

## 5. When a test fails

Read the failure before changing anything. Decide which is wrong: the code, the test, or the rule. If the rule is wrong, that is a decision ([`podbay-change`](../podbay-change/SKILL.md), section 1). Report a test you could not make pass, with its output; never delete or skip it to finish.
