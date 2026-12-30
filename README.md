# Podbay

Self-hosted mail that runs entirely in your own Cloudflare account. Email Routing brings mail in, the `send_email` binding sends it out, each mailbox is a Durable Object, and messages and files stay in your account's own storage.

> **Status: early development. Nothing here is ready for real mail.** The project has no release yet (the workflow for one is written: [Verifying a release](#verifying-a-release)), and no full security audit has run. Version 0.1 is gated on one ([security records](docs/security/README.md)).

## What it looks like

A conversation open beside the list. Every message and every person in these pictures is invented.

![A conversation open beside the list of the inbox](docs/images/conversation.png)

| The inbox | Writing, in the dark theme |
|---|---|
| ![The list of the inbox](docs/images/inbox.png) | ![The window a message is written in, with its formatting bar](docs/images/writing-dark.png) |

## What exists today

Everything below is built and tested in this repository. What is missing is in the [roadmap](docs/roadmap.md), and what is knowingly left open is in the [status](docs/status.md), section 3.

- **Accounts and access.** Sign-in with a password, an authenticator app and passkeys; invitations; recovery links; roles for the instance and memberships for each mailbox, checked on every route; an audit log.
- **Reading.** Conversations, places and nested labels, search with operators, a reading pane, keyboard shortcuts. Mail HTML goes through one sanitising renderer into a sandboxed frame, and remote images stay out until the reader asks. The bytes a message arrived as are kept and can be shown or downloaded.
- **Writing.** A formatting bar, recipients completed from the mail the mailbox has sent, drafts that save themselves and keep their files, replies written under their conversation.
- **Sending.** A sent message waits in the mailbox and leaves at its time: Undo for a few seconds after Send, "Send later", and a place that lists what is scheduled. A message that could not be sent comes back to Drafts with the reason.
- **Lists.** One request acts on many conversations, with Undo; Trash and Spam are emptied in one step; open tabs learn of changes within about a second.
- **Languages.** English and Turkish.
- **Optional, off by default.** An assistant on Workers AI that can read and draft but cannot send, and an MCP endpoint with per-mailbox keys.

## Try it locally

No Cloudflare account is needed. Local development uses simulated mail and never sends anything.

```bash
pnpm install
pnpm dev        # http://localhost:5173; then open /setup with the token from .dev.vars
```

You need Node 24 or newer and pnpm 12 (`corepack enable`); the browser tests also need Chrome and `openssl` (OpenSSL or the LibreSSL macOS has). To deliver a test message to the local server, see the commands in [`AGENTS.md`](AGENTS.md).

## Tests

```bash
pnpm check          # lint, static checks, typecheck, unit tests, build
pnpm test:workerd   # the handlers in the real Workers runtime, every binding local
pnpm e2e            # the built app in a real browser, on its own throwaway instance
```

None of them needs an account or a secret. Which tier proves what is in the [`podbay-testing`](.claude/skills/podbay-testing/SKILL.md) skill.

## Verifying a release

There is no release yet. The workflow that will make one, [`.github/workflows/release.yml`](.github/workflows/release.yml), is written and has not run. Each release it makes is one build from one tag `v<version>`, with four files: the built Worker and app as one archive (`podbay-<version>.tar.gz`), its manifest for installers (`podbay-<version>.manifest.json`, proposed in [ADR-0045](docs/adr/0045-the-release-manifest.md)), `SHA256SUMS`, and the signed attestation of the first two (`podbay-<version>.sigstore.json`). The attestation is a build provenance statement signed with a short-lived certificate issued to that workflow run; no key is kept anywhere.

Check each file with the GitHub CLI, naming the repository, the workflow that must have signed it and the tag it must come from:

```bash
version=0.1.0   # the release you downloaded
for file in "podbay-$version.manifest.json" "podbay-$version.tar.gz"; do
  gh attestation verify "$file" \
    --repo cloudhal-dev/podbay \
    --signer-workflow cloudhal-dev/podbay/.github/workflows/release.yml \
    --source-ref "refs/tags/v$version" \
    --deny-self-hosted-runners
done
```

Add `--bundle "podbay-$version.sigstore.json"` to verify against the bundle published with the release instead of fetching it from GitHub.

Then check that the commit the release was built from is on `main`, in a fresh clone (or after `git fetch origin main` in one you have):

```bash
commit=$(jq -r .commit "podbay-$version.manifest.json")
git clone --quiet https://github.com/cloudhal-dev/podbay.git podbay-check
git -C podbay-check merge-base --is-ancestor "$commit" origin/main && echo "on main"
```

Do not install a release whose commit is not on `main`. An installer also checks that the archive's SHA-256 digest is the manifest's `build.sha256`, and that the manifest's `tag` and `commit` are the ones it asked for. Leaving out `--signer-workflow` or `--source-ref` accepts any build of this repository, not this release.

## Documents

- [Roadmap](docs/roadmap.md): where the project is going, what is done, what comes next.
- [Status](docs/status.md): which rule is held by which check today, and what is knowingly left open.
- [Architecture](docs/architecture.md): what Podbay is, its components and the installer contract.
- [Feature scope and phases](docs/feature-scope.md): the experience bar, the feature matrix, the design principles.
- [Sign-in and access](docs/auth-and-access.md): accounts, roles, mailbox memberships, credentials for programs.
- [Engineering rules](docs/engineering-rules.md): the version policy, the security rules and the developer rules, each with its automated check.
- [Decisions](docs/adr/README.md): one record for each decision that changes a contract, a stored format or the direction.
- [The repository and its settings](docs/repository.md): which protections are in force since the repository opened, and what is still open.
- [Cloudflare facts](docs/cloudflare/README.md): what the code relies on about the platform, each with its source and the date it was read.

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request, and [`AGENTS.md`](AGENTS.md) for the layout, the commands and the rules; it is one page for people and coding agents alike. Planned work is in the [issues](https://github.com/cloudhal-dev/podbay/issues). The project's conduct rules are in [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md), and how it is run is in [`GOVERNANCE.md`](GOVERNANCE.md).

## Security

Do not open a public issue for a vulnerability. [`SECURITY.md`](SECURITY.md) says how to report one privately and what is in scope.

## Home

The project's home is `podbay.cloudhal.dev` ([ADR-0003](docs/adr/0003-project-home-on-cloudhal-dev.md)). It holds the documentation, built from [`docs/`](docs/) by `pnpm docs:build` and published by hand, so it can be older than this repository ([ADR-0050](docs/adr/0050-the-documentation-site.md), proposed). No Podbay instance runs there.

## Origin

Podbay starts from Cloudflare's [`agentic-inbox`](https://github.com/cloudflare/agentic-inbox) reference app. The files that came from it are listed in [`copies.json`](copies.json); see [`NOTICE`](NOTICE).

## Licence

Apache-2.0. See [`LICENSE`](LICENSE).
