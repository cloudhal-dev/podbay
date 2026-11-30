# ADR-0045: A release carries one manifest, in JSON, that installers read, attested and signed with the build

- Status: **Proposed**
- Date: 2026-11-30
- Decided by: not yet: the project lead accepts or changes it
- Proposed by: the coding agent, for issue [#21](https://github.com/cloudhal-dev/podbay/issues/21)
- Takes up: the installer contract of the [architecture](../architecture.md#5-the-installer-contract), section 5 ("Each version ships a bundle, a manifest and a signed statement"), and issue [#44](https://github.com/cloudhal-dev/podbay/issues/44), which builds the installer side after version 0.1.
- Sources: read on 2026-11-30 on `main` at 9debd08 and listed at the end. No Cloudflare fact is added; the one the manifest relies on (the plan) is in the [ledger](../cloudflare/ledger.json). The release workflow and the script that writes the manifest are built beside this record and have not run; nothing has been released.

## Context

There is no release. Version 0.1 is to be one build that anyone can check came from this repository at a named commit (#21). The architecture promises installers a manifest that lists "the Worker, its bindings, Durable Object migrations, queues and assets", but says nothing of its form.

An installer is another program, perhaps not the project's, that reads the manifest before it deploys a release into a person's account: to know which resources to create, which secrets to ask for, which migrations to run, and whether the account's plan fits. Once one installer reads it, its fields are a contract (rule D12), so the form is decided here before the first release.

## Findings

- **What a release is built from.** `pnpm check` ends with `pnpm build`, which writes `dist/`: the Worker as the Vite plugin bundles it, with the configuration it generates, and the app's static files. The workflow archives that directory as it is.
- **The configuration.** `wrangler.jsonc` has six bindings (`EMAIL` send_email, `DB` D1, `BUCKET` R2, `AI` Workers AI, `MAILBOX` and `EMAIL_AGENT` Durable Objects), two Durable Object migrations (`v1`, `v2`, each `new_sqlite_classes`), four variables with defaults, no compatibility flag (Node.js compatibility is on by the date, ledger `runtime.nodejs_compat.default`) and no queue. Its resource names (`podbay`, a database id of zeros) are placeholders: the architecture says names come from the deployer.
- **The secrets.** `.dev.vars.example` names `AUTH_SECRET` and `SETUP_TOKEN` as set and `POLICY_AUD` and `TEAM_DOMAIN` in comments, as optional (both or neither).
- **The migrations.** D1: eleven files in `migrations/`, `NNNN_name.sql`; Wrangler records each applied file by its name, and the health answer reports the last (`schema.d1`). The mailbox: 22 named migrations in `modules/mail/worker/durableObject/migrations.ts`, applied by each mailbox when it wakes; the health answer reports the last the code carries (`schema.mailbox`).
- **The version.** The health answer reports `version` from the root `package.json`, which is `0.0.0` today.
- **The plan.** Sending to any recipient needs Workers Paid (ledger `plan.email_sending.workers_paid`). Whether D1 and R2 fit Workers Free is not in the ledger.
- **Attestation.** GitHub's `actions/attest` (v4.2.2, read on GitHub on 2026-11-30) makes a SLSA build provenance statement for named files, signed "using a short-lived Sigstore-issued signing certificate", on Sigstore's public-good instance for a public repository, stored in the repository's attestations and given to the workflow as a Sigstore bundle. The job needs `id-token: write` and `attestations: write`. Its README says `actions/attest-build-provenance` is "simply a wrapper" on it from version 4. `gh attestation verify` checks a file against the repository, the signing workflow, the source ref and the runner, online or with a bundle on disk.
- **The repository.** Immutable releases are on, and the environment `release` needs the project lead's review and deploys only from tags `v*` ([repository](../repository.md)).

## Options

The form:

| | Option | For | Against |
|---|---|---|---|
| A | **One JSON file beside the archive, with a version of its own form** | Every installer reads JSON; one file is attested with the archive; a field added later does not break a reader | A person reads it less easily than a page |
| B | The configuration Wrangler generates, shipped as it is | Nothing to write | It holds the placeholder names, no secret names, no mailbox migrations and no plan; its form is Wrangler's and changes with Wrangler |

How it is signed:

| | Option | For | Against |
|---|---|---|---|
| C | **GitHub's artifact attestation: SLSA provenance, keyless, by the job's own OIDC token** | No key to keep or lose; the signature names the workflow, the commit and the tag; verified with one command | Rests on GitHub and Sigstore being there to verify online; offline needs the bundle |
| D | C and a signature by a key the project lead holds | Does not rest on GitHub's identity alone | A key to keep, rotate and protect; a stolen key signs anything |

## Decision

Options A and C, all proposed. Five questions are the lead's; each has the option this record recommends, and the decisions below follow it.

### Questions only the lead can answer

1. **The form.** (a) **One JSON file with `manifestVersion`** (recommended), Option A. (b) Option B.
2. **What a version is.** (a) **The tag is `v` and the version of `package.json`, and the build refuses any other tag** (recommended): the health answer reports that version, so an installer can match a running instance to its manifest. (b) The tag alone, whatever `package.json` says.
3. **How it is signed.** (a) **GitHub's artifact attestation only** (recommended), Option C. (b) Option D.
4. **The minimum plan the manifest names.** (a) **Workers Paid** (recommended): every promise of a release holds there, from the ledger. (b) Workers Free, with sending limited to verified addresses, once the ledger records that D1, R2 and Durable Objects with SQLite fit it.
5. **Who lets a release run.** (a) **The project lead alone: only the lead may create a tag `v*` (a ruleset of its own, `release tag creation`), the lead checks in the review of the environment `release` that the commit is on `main`, and the lead publishes the draft** (recommended). (b) Anyone who may push a tag `v*`, with the environment's review and the draft as the gates.

### The manifest

6. **One file per release**, `podbay-<version>.manifest.json`, UTF-8 JSON, written by `scripts/release-manifest.ts` from the repository at the tagged commit. Its fields:

   | Field | Holds |
   |---|---|
   | `manifestVersion` | `1`, the version of this form |
   | `product`, `version`, `tag` | `podbay`; the version of `package.json`; the tag, `v` and that version |
   | `repository`, `commit` | `owner/name`; the full commit id the tag names |
   | `build` | The archive: `file` (its name), `sha256` (its digest, hexadecimal), `bytes` |
   | `worker` | `compatibilityDate`, `compatibilityFlags`, and `assets` as `wrangler.jsonc` writes it |
   | `bindings` | Each binding: `name` (the binding the code reads), `type` (`send_email`, `d1`, `r2_bucket`, `ai`, `durable_object`, `queue`), and `className` for a Durable Object. Never a resource's name or id: the deployer chooses those |
   | `durableObjectMigrations` | The steps of `migrations` in `wrangler.jsonc`, each as Wrangler writes it (`tag`, and its directives), so an installer hands them to Wrangler unchanged |
   | `variables` | Each variable's `name` and its `default` |
   | `secrets` | Each secret's `name` and whether it is `required`. Never a value |
   | `migrations` | `d1`: every file name in order, the last being what the health answer's `schema.d1` reports once all are applied; `mailbox`: every name in order, the last being `schema.mailbox` |
   | `queues` | `producers` (binding names) and `consumers` (queue names as configured); both empty today |
   | `plan` | `minimum` (question 4) and `facts`, the ledger ids it rests on |

7. **Nothing is left out by accident.** The script classes every key of `wrangler.jsonc`, and refuses a key it does not know: a new kind of binding is added to the script, and to this table, before a release can carry it.
8. **Versioning.** A field may be added within a version; an installer ignores a field it does not know. Removing or renaming a field, or changing what one means, is a new `manifestVersion` and a new record. An installer refuses a `manifestVersion` it does not know.

### The release

9. **Where it is published.** As assets of a GitHub release under the tag: the archive `podbay-<version>.tar.gz` (the `dist/` that `pnpm build` wrote, made the same way each time: names sorted, one owner, the commit's time), the manifest, `SHA256SUMS`, and the signed bundle `podbay-<version>.sigstore.json`. The workflow leaves it as a draft; the lead publishes it, and it cannot change after that.
10. **Built once, from the tag, from `main`.** One job first refuses a commit that is not an ancestor of `main`, fetched by name in the run; then it installs from the lockfile, runs `pnpm check` (which builds), refuses a built tree that holds an environment file or local state, and writes the archive and the manifest. It holds no permission that writes.
11. **Attested and signed by another job.** It takes the two files, checks their sums, and makes one provenance statement for both with `actions/attest`, signed with its own OIDC token. Only it holds `id-token: write` and `attestations: write`; it checks out and installs nothing.
12. **The draft by a third job.** Only it holds `contents: write`; it runs no code of the repository. `pnpm static workflows` refuses, in a job that writes, a checkout or setup action and any command naming `pnpm`, `npm`, `npx`, `node` or `scripts/`.
13. **How an installer verifies**: the manifest first, then the archive, each with `gh attestation verify <file> --repo cloudhal-dev/podbay --signer-workflow cloudhal-dev/podbay/.github/workflows/release.yml --source-ref refs/tags/<tag> --deny-self-hosted-runners` (with `--bundle podbay-<version>.sigstore.json` to use the published bundle); then the archive's digest against `build.sha256`, the manifest's `commit` and `tag` against what it asked for, and that the `commit` is an ancestor of `main` in a fresh clone or fetch (`git merge-base --is-ancestor <commit> origin/main`).

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B10: CI and releases | Someone who can push a tag; a dependency's install script in the build; a forged archive | Only the lead may create a tag `v*`, and the lead's review checks that the commit is on `main` (question 5); the build refuses a commit not on `main` (decision 10); the build job holds no token that writes or signs, and the jobs that write run no code of the repository (decisions 10 to 12); the attestation names the workflow, the commit and the tag, and the manifest names the archive's digest (decision 13) | `pnpm static workflows` refuses a write not named for its job in `WRITES`, a workflow that writes and starts on anything but a pushed tag `v…`, and a job that writes and checks out, sets up or runs the repository's tools (`test/unit/workflows.test.ts`); `test/unit/release-rulesets.test.ts` holds the record of the creation ruleset to one bypass actor and to the workflow's tag patterns; the release workflow itself passes |
| B7: bindings and secrets | Whoever reads a release | The manifest carries secret names only; the built tree is refused when it holds an environment file or local state | `test/unit/release-manifest.test.ts`: a value in `.dev.vars.example` never reaches the manifest; `.dev.vars`, `.env`, `.wrangler/` and `.e2e/` are refused in the tree |
| B9: dependencies | A package of the lockfile | Installed from the frozen lockfile, as CI does, with no Actions cache | By review of the workflow |

What stays possible: only someone who may create a tag `v*` can start a release, so the release is as strong as that rule, and the rule is recorded and not yet applied (the lead applies it). The review of the environment checks that the commit is on `main`, and a verifier checks it again (decision 13); what reaches `main` is held by its own ruleset, not by the signature. A verifier who omits `--signer-workflow` or `--source-ref`, or the check against `main`, accepts any build of this repository.

## Persisted formats, routes and names (rule D12)

- The manifest's form, version 1, as decision 6 gives it, and its file name `podbay-<version>.manifest.json`.
- The names of the other assets: `podbay-<version>.tar.gz`, `podbay-<version>.sigstore.json`, `SHA256SUMS`.
- The tag form `v<version>` (question 2).
- The workflow's path `.github/workflows/release.yml`, which a verifier names as the signer: moving it breaks every verification command that names it.

## What is not decided here

- The gate on a current audit record (rule S18): the workflow does not read `docs/security/audits/` yet; until it does, the lead checks the gate when reviewing the environment.
- A software bill of materials, attested beside the provenance.
- Releases built by an installer from the source rather than taken from the archive.
- Where an installer keeps what it verified.

## Consequences

- The architecture's line on the signed release is true once the first release is published, not before.
- `scripts/release-manifest.ts` and `.github/workflows/release.yml` follow this record; a change to either that changes a field is a change to this record first.
- Before the first tag: the lead accepts or changes this record; the lead applies the ruleset `release tag creation` (`.github/rulesets/release-tag-creation.json`); `package.json` carries the version; the environment's reviewers and tag rule are checked; the audit before version 0.1 ([#22](https://github.com/cloudhal-dev/podbay/issues/22)) has its record.

## Triggers

Look again when one of these is true:

- An installer needs a field the manifest lacks, or reads one differently.
- `wrangler.jsonc` gains a kind of binding, a queue or an environment.
- The ledger records what Workers Free allows (question 4).
- GitHub's attestations or `gh attestation verify` change how a statement is signed or checked.

## Sources

- Issues [#21](https://github.com/cloudhal-dev/podbay/issues/21) and [#44](https://github.com/cloudhal-dev/podbay/issues/44).
- The repository at 9debd08: `wrangler.jsonc`, `migrations/`, `modules/mail/worker/durableObject/migrations.ts`, `.dev.vars.example`, `package.json`, `workers/routes/account.ts` (the health answer), `docs/architecture.md` (sections 3 and 5), `docs/repository.md`.
- The ledger: `plan.email_sending.workers_paid`, `runtime.nodejs_compat.default`, `wrangler.migrations.new_sqlite_classes`.
- `actions/attest` at v4.2.2 (commit 1e69f48), its README and `action.yml`; `actions/attest-build-provenance` at v4.2.2, its README; `actions/download-artifact` v8.0.0 release notes (a digest that does not match fails the download); `gh attestation verify --help` and `gh release create --help` (gh 2.102.0). Read on GitHub on 2026-11-30.
