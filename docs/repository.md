# Podbay: the repository and its settings

- Companion to [`GOVERNANCE.md`](../GOVERNANCE.md), [`CONTRIBUTING.md`](../CONTRIBUTING.md) and the [status](status.md).
- Question answered here: where the repository lives, which settings guard it and which are in force today.

The repository is `github.com/cloudhal-dev/podbay`. Settings live on GitHub, not in the tree, so this page is their record, with its machine-readable half in [`.github/rulesets/`](../.github/rulesets/) and [`.github/repository.json`](../.github/repository.json): change the setting, this page and those files in the same sitting. They are compared with GitHub by a check (section 6, [issue #91](https://github.com/cloudhal-dev/podbay/issues/91)).

**Last compared in full** (every ruleset with its bypass actors and every setting of `.github/repository.json`, by `node scripts/repo-settings.ts` with a maintainer's `gh` login): **2026-11-30, by the auditor (Claude) with the project lead's `gh` login; no difference.** Whoever runs it next writes the date and their name here.

## 1. Public since 2026-11-18

The repository is **public**. It opened before the name "Podbay" had its trademark review: [ADR-0017](adr/0017-the-repository-opens-before-the-name-is-reviewed.md) amends ADR-0001 (decision 8) and ADR-0003 so that the review ([issue #4](https://github.com/cloudhal-dev/podbay/issues/4)) is done before version 0.1 is released. If the review fails, the project is renamed by a new decision before any release.

Everything pushed, every issue, pull request and comment is public. No other mail product is named, and no real mail, address or token goes into the repository or its tracker.

## 2. In force today

| Setting | Value | Why |
|---|---|---|
| Ruleset `main` | `main` cannot be deleted or force-pushed. A change arrives by pull request, merged with a merge commit, with a review from an owner of the code for the paths in [`.github/CODEOWNERS`](../.github/CODEOWNERS) and every conversation resolved. Five checks must be green: `pnpm check (Node 24)`, `pnpm check (Node 26)`, `pnpm e2e (browser)`, `commits (form and sign-off)` and `dependency review`. Code scanning must find no new security alert of level high or above and no new error. A repository administrator may merge their own pull request without the review; nobody can push past the pull request | Rule S16; [`.github/rulesets/main.json`](../.github/rulesets/main.json) |
| Ruleset `release tags` | A tag cannot be moved or deleted, by anyone. It does not limit who may create a tag; the ruleset that will is recorded and not yet applied (section 4) | [`.github/rulesets/release-tags.json`](../.github/rulesets/release-tags.json) |
| Merging | Merge commits only; squash and rebase are off. Auto-merge is on: a pull request merges by itself once its requirements are met | A change keeps its commits and their messages |
| Branches | Deleted when their pull request merges; "Update branch" offered | |
| Sign-off | Required for commits made on the web | Every commit carries `Signed-off-by` ([`CONTRIBUTING.md`](../CONTRIBUTING.md)) |
| Secret scanning | On, with push protection: a push that carries a known kind of credential is refused | Rule S6 |
| Private vulnerability reporting | On: the form [`SECURITY.md`](../SECURITY.md) links to | |
| Code scanning | Default setup, query suite `extended`, for the workflows and for JavaScript and TypeScript, on `main` and on every pull request | Rule S16 |
| Workflows from forks | Wait for a maintainer's approval for every outside contributor (`all_external_contributors`), not only the first time | Rule S16 |
| Actions that may run | GitHub's own and `pnpm/action-setup`, each pinned by full commit id; GitHub refuses a workflow that is not | Rule S16 |
| The workflow token | Read-only by default; workflows cannot approve pull requests. Only two jobs of the release workflow write, each by name in `pnpm static workflows` | Rule S16 |
| Runners | GitHub's hosted standard runners only. The repository has no self-hosted runner and must never get one while it is public: a pull request from anyone could run code on it | Rule S16 |
| Artifacts and logs | Kept 90 days, the most GitHub allows | |
| Releases | Immutable releases are on. The environment `release` needs a review from the project lead and deploys only from tags `v*`; a repository administrator may pass its review (`can_admins_bypass` is on, read on 2026-11-30). The release workflow's build job runs in it ([issue #21](https://github.com/cloudhal-dev/podbay/issues/21)); the workflow has not run yet | Rule S16 |
| Dependabot | Alerts and security updates on; weekly version updates by [`.github/dependabot.yml`](../.github/dependabot.yml) | Rules V2 and S15 |
| Issues and discussions | Issues through two forms; blank issues are off, and a vulnerability is sent to the private report. Questions go to [Discussions](https://github.com/cloudhal-dev/podbay/discussions) | [`SECURITY.md`](../SECURITY.md) |
| Wiki and projects | Off | Documents live in `docs/`, where the checks read them |

The checks of [`.github/workflows/checks.yml`](../.github/workflows/checks.yml) run on every pull request and every push to `main`: `pnpm check` and `pnpm test:workerd` on two versions of Node, and `pnpm e2e`. Since [issue #42](https://github.com/cloudhal-dev/podbay/issues/42) the browser tests about the content policy and the mail frame also run in Firefox and in WebKit, as `pnpm e2e (firefox)` and `pnpm e2e (webkit)`; since [issue #91](https://github.com/cloudhal-dev/podbay/issues/91) a job `repository settings (against their record)` runs on every push to `main` and in the weekly run (section 6). Neither is a required check (section 4). They use no secret and no account. On 2026-11-18 the Actions cache of the repository held about 1.1 GB.

The release workflow, [`.github/workflows/release.yml`](../.github/workflows/release.yml), runs only when a tag `v*` is pushed, and has not run yet. Only someone who may create a tag `v*` can start a release. Its build job waits for the environment `release`, in whose review the project lead checks that the commit is on `main`; it then refuses a commit that is not an ancestor of `main` as fetched in the run, installs and checks as CI does without a cache, and writes nothing; a second job attests and signs the archive and the manifest with its own OIDC token ([ADR-0045](adr/0045-the-release-manifest.md), proposed); a third makes a draft release, which the project lead publishes. It uses no secret: the jobs that write use the run's own token.

## 3. Asked for and not given

Asked for on 2026-11-18 and still off afterwards, because GitHub does not give them to this repository:

- secret scanning for patterns that belong to no provider (generic passwords and keys);
- validity checks of the credentials secret scanning finds.

## 4. How it opened, and what is still open

On 2026-11-18 the repository was made public. The two rulesets were created from their files, and the settings of section 2 were turned on. Right after the visibility changed, GitHub refused the rulesets for some seconds ("Repository has been locked") and took them on the second try. The first code scanning run found twenty alerts, none of them a vulnerability: eleven in tests and tooling were dismissed with their reason on the alert, and nine are corrected by [pull request #60](https://github.com/cloudhal-dev/podbay/pull/60).

Each browser test file that read the run's own session or account (`.e2e/`) and sent it to the local test server raised the alert `js/file-access-to-http` again, and it was judged and dismissed nine times with the same reason ([issue #63](https://github.com/cloudhal-dev/podbay/issues/63)). The code scanning setup was not changed for it. Instead the test files take the account, the shared session and the state directory from the shared fixture, [`apps/podbay/test/e2e/fixtures.ts`](../apps/podbay/test/e2e/fixtures.ts) (`runAccount`, `asOwner`, `deliverToRun`, `RUN_STATE`), which is the one place that reads those files and makes the requests that carry them. [`test/unit/e2e-files.test.ts`](../test/unit/e2e-files.test.ts) fails when a test file names `.e2e/` or one of the run's files itself, so a new browser test file cannot bring the read back, and the alert is judged in the fixture alone.

Still open:

- **Who may create a tag `v*`: recorded, not yet applied.** [`.github/rulesets/release-tag-creation.json`](../.github/rulesets/release-tag-creation.json) records a ruleset, `release tag creation`, that lets only the project lead create a tag matching `refs/tags/v*` (the lead is its one bypass actor; its rule is `creation`). It is a ruleset of its own, not a rule added to `release tags`, because a bypass actor passes every rule of its ruleset, and nobody may pass moving or deleting a tag. The project lead applies it; until then anyone who can push may create a tag `v*` and start the release workflow. `test/unit/release-rulesets.test.ts` holds the record to that rule.
- **Two-factor sign-in is not required by the organisation.** It is the project lead's setting, for the whole organisation.
- **The name review** ([issue #4](https://github.com/cloudhal-dev/podbay/issues/4)), before version 0.1 ([ADR-0017](adr/0017-the-repository-opens-before-the-name-is-reviewed.md)).
- **The files of the rulesets are a record, not the source.** GitHub holds the rulesets; the files say what they must be. Since [issue #91](https://github.com/cloudhal-dev/podbay/issues/91) a check compares the two (section 6), and the ruleset `release tag creation` is listed in `.github/repository.json` as recorded and not yet applied (`pendingRulesets`): the check fails once it is applied until the record says so.
- **Questions for the project lead** (the ruleset of `main` is the lead's; nothing here changes it):
  1. *Are `pnpm e2e (firefox)` and `pnpm e2e (webkit)` to be required checks on `main`?* They are not. They were added on 2026-11-30 ([issue #42](https://github.com/cloudhal-dev/podbay/issues/42)) and had not run on GitHub when this was written; a first green run of each on a pull request, and a few weeks of runs without a failure that is the runner's and not the engine's, would be the ground for making them required. Making one required is a change to `.github/rulesets/main.json` and to the ruleset in the same sitting, and the settings check (section 6) holds the two together.
  2. *Is `repository settings (against their record)` to run on pull requests, or be required?* It runs on pushes to `main` and weekly, and is not required: a pull request cannot change a setting, and a setting changed on GitHub would turn every open pull request red at once. A failure is seen through GitHub's notice of a failed run on `main` (as for the weekly run, [status](status.md), section 1).
  3. *The maintainer's half* of the comparison (section 6) needs someone with an administrator's `gh` login. How often it is run (at each change of a setting, and before each release?) is the lead's to say.

## 5. Labels and milestones

Issues carry one kind (`bug`, `enhancement`, `documentation`, `tests`), the areas they touch (`area: app`, `area: worker`, `area: mailbox`, `area: auth`, `area: assistant`, `area: release`, `area: repository`), and where they apply `security`, `i18n`, `decision` (a decision record comes before code) and `needs lead` (only the project lead can close it). A new issue starts with `triage`.

Milestones follow the [roadmap](roadmap.md): "Before the repository is public", then its milestones 2, 3 and 4, then phase B. The roadmap gives the order; an issue carries the detail.

## 6. How the record is compared with GitHub

[`scripts/repo-settings.ts`](../scripts/repo-settings.ts) compares GitHub with the record and prints every difference, either way: a ruleset or a value GitHub holds that the record does not, one the record holds that GitHub does not, and a field of a ruleset GitHub answers that its file lacks. It only reads (GET). It has two readers, because no token a workflow can hold reads every setting:

| Reader | Command | Compares |
|---|---|---|
| The workflow's own token, read-only, no secret | `node scripts/repo-settings.ts --token`, in the job `repository settings (against their record)` of the checks workflow, on every push to `main` and weekly; the job asks for `contents: read` and `actions: read` and nothing else | Every ruleset against `.github/rulesets/`, **without its bypass actors**; the settings of `.github/repository.json` marked `"reader": "token"`: visibility, default branch, issues, projects, wiki, discussions, sign-off on the web, private vulnerability reporting, and the environment `release` (its reviewer, whether an administrator may pass it, the tags it deploys from) |
| A maintainer's own `gh` login, an administrator of the repository | `node scripts/repo-settings.ts` | All of the above, the bypass actors too, and the settings marked `"reader": "maintainer"`: merging, secret scanning and push protection, Dependabot alerts and security updates, code scanning's default setup, which actions may run and the pinning by commit, the workflow token's defaults, approval of workflows from outside contributors, the retention of artifacts, immutable releases, and that there is no self-hosted runner |

**What a workflow's token can read, from GitHub's documentation, read on 2026-11-30:**

- The token is "a GitHub App installation access token", limited to the repository ([`GITHUB_TOKEN`](https://docs.github.com/en/actions/concepts/security/github_token)). The permissions a workflow may give it are listed in the [workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions); `administration` is not one of them.
- In the [permissions of the REST API](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens), listing and reading the repository's rulesets, `GET /repos/{owner}/{repo}` and private vulnerability reporting need "Metadata" (read); the environments and their deployment branch policies need "Actions" (read). Branch protection, the Actions permissions, code scanning's default setup, immutable releases, the runners, Dependabot alerts and security fixes need "Administration" (read), which a workflow's token cannot have.
- A ruleset's bypass actors are returned only to someone with write access to the ruleset ([repository rules](https://docs.github.com/en/rest/repos/rules#get-a-repository-ruleset)). Merge settings in `GET /repos/{owner}/{repo}` need `contents: write`, and `security_and_analysis` an administrator ([repositories](https://docs.github.com/en/rest/repos/repos#get-a-repository)). The job holds neither.
- Seen the same day: without any token, GitHub answers this public repository's rulesets (without bypass actors), its environments and private vulnerability reporting, and the comparison of the token's half against those answers found no difference. The job's first run on `main` is the first run with the token itself.

Nothing in either half needs a secret or a permission that writes. A setting changed on GitHub is changed in its file and on this page in the same pull request; the job then passes on the push that merges it. A ruleset recorded and not yet applied is listed in `pendingRulesets`, and the check fails once GitHub holds it until it is taken out of that list. Run in a repository of another name, the job compares nothing and passes only in a fork; anywhere else it fails, so that a rename or a move of the repository changes `"repository"` in `.github/repository.json` instead of stopping the check unseen. The job is one of the two that `pnpm static workflows` lets hand the run's token to a step (`TOKEN_READERS`).
