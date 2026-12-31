# ADR-0050: The documentation site is built from `docs/` and served by a Worker of its own that holds only files

- Status: **Proposed**
- Date: 2026-12-31
- Decided by: not yet: the project lead accepts or changes it
- Proposed by: the coding agent. The project lead asked for the site on 2026-12-31: Starlight, from the repository's `docs/` and its decision records, at `podbay.cloudhal.dev`.
- Takes up: [ADR-0003](0003-project-home-on-cloudhal-dev.md), decision 1 (the home is `podbay.cloudhal.dev`: "the project site, the documentation and the setup guide"), and [ADR-0018](0018-one-workspace-one-worker-many-modules.md), which left "a second Worker" for later. Both are accepted and not edited; ADR-0018 still holds for the product, which stays one Worker.
- Sources: read on 2026-12-31 on `main` at 11c81ef, and in the pages listed at the end, whose facts are in the [ledger](../cloudflare/ledger.json). The site was built beside this record, and published on 2026-12-31 with the lead's word, which is not an answer to the questions below.

## Context

The documents are Markdown files that only GitHub shows: no search over them alone, no list of decisions beside the page, no order for someone who comes for the first time. ADR-0003 named the home, and nothing is there.

What the site must not become:

1. **A second copy.** A document that exists twice is wrong in one of the places, so `docs/` stays the one source and nothing made from it is committed.
2. **A part of Podbay.** ADR-0018 keeps the product in one Worker, with one guard. The site is not the product: nobody who installs Podbay needs it.
3. **A way in.** The site, and the trial instance at `mail.cloudhal.dev`, are both under `cloudhal.dev`, so a browser treats them as one site. A script that got onto a page of the documentation would run beside an instance.

## Options

| | Option | For | Against |
|---|---|---|---|
| A | The app's own Worker also serves the documents, by hostname | One deployment | A Worker has one collection of assets, so every installation would carry the project's site; the app's guard would learn of a second host |
| B | GitHub shows the files, as today | No work | No home, no search, no order |
| C | GitHub Pages | Free, beside the repository | It sends no response headers of the project's choosing, so no content policy by header (rule S11), and it is a second host to govern |
| D | **A Worker of its own with static assets and no script** | Its own headers; requests to static assets are free; nothing to bind and nothing to run | A second deployment, and a set of build tools that only the site uses |

## Decision

Option D.

1. **The site is `apps/docs/`** (`@podbay/docs`), a workspace package built with Astro and its Starlight theme, both pinned in the catalog. It takes one thing from the product, the list of response headers (`@podbay/platform/security-headers`), and nothing of the product takes anything from it.
2. **Its Worker is `podbay-docs`, and it holds files only**: no script, no binding, no variable, no secret, no `workers.dev` address and no preview address, on the one hostname `podbay.cloudhal.dev`. Its configuration is `apps/docs/wrangler.jsonc`, and `pnpm static site` refuses any key it does not name.
3. **The pages are made from `docs/` when the site is built and are never committed.** A title is the document's first heading; the state shown beside a decision is read from the record itself. An accepted record is not touched. One page is written by hand, the home page.
4. **What has a page is a list** (`apps/docs/site/pages.ts`): the architecture, the feature scope, sign-in and access, the roadmap, the status, the engineering rules, the security records, the page on Cloudflare facts, and every decision record. The live check and the record of the repository's settings are working notes and stay on GitHub. A new document in neither list stops the build, so leaving one out is always a decision.
5. **A link leads to a page, or to the file on GitHub.** One that leads nowhere stops the build, and so does a heading that is not there, in the documents and again in the built pages.
6. **Nothing comes from another host**: no script, font, picture, counter or tracker. The search runs in the reader's browser over an index that is part of the site. The build refuses an element or a `url()` that loads from elsewhere, and the content policy refuses the rest.
7. **The scripts of the pages are a list.** The content policy allows the site's own origin, and inline only the scripts whose hashes are committed in `apps/docs/site/headers.ts`, all Starlight's. The build stops at any other, so a script that a document brought in is refused and never allowed by its own hash. Beside that the policy lets the search run WebAssembly, and code samples carry their colours in style attributes. Markup in a document is shown as words; where one slips past that, the build refuses what could act (a script, a frame, a form, `<meta http-equiv>`, an event attribute).
8. **The home page says that Podbay is not ready for real mail**, until that changes in the roadmap.
9. **CI builds the site on every pull request**, as a step of the required check jobs. It is not in `pnpm check`, which the release runs: the site's build tools never run beside a build that is signed.
10. **Publishing is a command the lead allows**: `pnpm docs:build --from-main`, which refuses anything but a clean checkout of `main`, and then `wrangler deploy --config apps/docs/wrangler.jsonc`. No workflow holds a Cloudflare token for it.

**Questions for the lead**

- **Q1. Is the list of decision 4 right?** (a) **Recommended:** as it stands. (b) The live check has a page too: it is open on GitHub anyway, but it is the diary of one instance and not a description of Podbay.
- **Q2. Who publishes after the first time?** (a) **Recommended:** the command, by hand, when documents changed: no token leaves the lead's machine, and the site can be older than `main`. (b) A workflow on `main`, with a token that may deploy this one Worker: always current, and the repository's first secret that can change something at Cloudflare. That needs a record of its own.

## Security: the boundaries it touches

| Boundary | What could go wrong | What holds it | Proof |
|---|---|---|---|
| B11: one site with the trial instance | A script on a page of the documentation acts beside a signed-in instance | Decisions 6 and 7: no script that is not on the list, nothing from another host; `Cross-Origin-Resource-Policy` and `frame-ancestors 'none'`. The instance refuses a request from another origin, and its cookies are its own host's (B3) | `pnpm docs:build`, `test/unit/docs-site.test.ts` |
| B7: bindings | The site's Worker is given a binding or a secret | Decision 2: there is no script that could use one, and the configuration is held key by key | `pnpm static site`, `test/unit/docs-site.test.ts` |
| B9: dependencies | Astro and Starlight bring about 215 packages | The same pins, age, licences and review as every other; none is in the Worker or the app that Podbay installs, and the static check refuses an import either way, by name or by path | `pnpm static pins`, `licences`, `site` |
| B10: CI and the release | A package of the site changes the app that is built and signed | The site is built in the check jobs alone, which hold no secret and no permission that writes, and never in the release (decision 9) | `test/unit/docs-site.test.ts`, `pnpm static workflows` |

## What this does not do

- **A setup guide.** ADR-0003 names one; it is written when an installation is something to guide. The home page has the steps to try Podbay locally, which are the README's.
- **Versions of the documents.** There is no release; the site describes `main`.
- **Another language.** The repository is in English. Starlight can hold more than one when the documents do.

## Consequences

- Two packages of the site are to be looked at with every update: Starlight is a 0.x package (a dated exception in `package.json`), and `@astrojs/mdx` is held at the newest version that fits the Markdown processor Starlight brings.
- `svgo`, which Astro brings, names versions of `css-select` and `css-what` with known vulnerabilities, and no newer Astro or `svgo` mends that. Both are forced to the mended versions (`overrides` in `pnpm-workspace.yaml`, which the pins check reads and allows only as "catalog:"), until `svgo` moves on.
- A push that changes documents does not change the site until someone publishes.
- Attaching the hostname makes a DNS record and a certificate, and the certificate's name is in public logs. Taking the site down leaves the certificate, which is removed by hand.

## Triggers

- The product asks for a second Worker of its own: that is ADR-0018's question and not answered here.
- The site is found older than `main` more than once: Q2 is asked again.

## Sources

Read on 2026-12-31: `workers/static-assets/` with its pages on billing, headers, HTML handling and static site generation; `workers/wrangler/configuration/`; `workers/configuration/routing/custom-domains/` (all under developers.cloudflare.com). The Astro and Starlight packages as installed, at the versions the catalog pins.
