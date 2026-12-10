# Review guidance: github-workflows-wordpress

Every workflow in `.github/workflows/` is a reusable workflow (`on: workflow_call` only), and every `composites/<name>/action.yml` is a composite action. PMC theme repos and `pmc-plugins` call both at `@main`. There is no release step: merging is shipping. Nothing runs on this repo's own PRs, so no actionlint, shellcheck, YAML or expression check catches mistakes here. Syntax errors in YAML, `${{ }}` expressions and shell are in scope. Evidence below cites merged PRs in this repo.

## Contracts and coupling

### R1. The `workflow_call` and composite interface is public API

Flag, in `.github/workflows/*.yml` and `composites/*/action.yml`:

- removing or renaming an input, secret or output, renaming or deleting a workflow file, or renaming a `composites/<name>/` directory;
- changing an existing input or secret to `required: true`, or adding a new required one;
- a step that reads `secrets.X` when `X` is not declared under `on.workflow_call.secrets`;
- a workflow file whose `on:` is anything other than `workflow_call`.

Why: callers pass these values to `...@main`, and `qat.yml` and the `pmc.yml` jobs run in every theme and `pmc-plugins`. A secret a caller still passes that is no longer declared, or a newly required value a caller does not pass, fails that caller's next run. New inputs and secrets should be optional with a safe default. Keep a retired one declared and optional until no caller passes it. Name secrets generically (`SSH_KEY`) and let callers map them.

Severity: High. Seen in #29, #41, and #53 (dropped secrets that older callers still passed; #55 re-declared them).

### R2. Keep `templates/` and `README.md` in step with the interface

When a PR adds a workflow or composite meant for every theme, renames or removes an input or secret, makes one required, or changes the stale-PR dispatch contract (`dry_run`, `operations_per_run`, the caller's `workflow_dispatch` trigger, `STALE_PRS_LIVE`), check that the caller example in `templates/` and, for the stale-PR flow, the README "Stale PRs" section change with it. Adding an optional input with a default needs no template change (#64). `qat`, `jira-sync`, `vercel`, `build-larva` and `pmc-qa-vip-go` have no template; flag a missing one only when the PR says every theme should run the workflow.

Why: theme maintainers copy the templates. A stale template means callers either break (R1) or run with wrong inputs.

Severity: Low. Seen in #41, #75, #81.

### R3. Refs must exist after merge; cross-repo dependencies merge first

Flag `uses:` lines that point at a non-default branch of an org repo, such as `@feature/qat`: this repo's workflows and composites, `penske-media-corp/pmc-github-actions`, `penske-media-corp/github-action-wordpress-test-setup`. The dependency's PR must be merged and the ref switched to `@main` before this PR merges. For a new third-party action, flag a branch ref (`@master`, `@main`) or a major version older than the one sibling workflows already use (for example `actions/checkout` below `v4`). If the description of a PR that changes `qat.yml` or a composite's behavior links no run in a consuming repo (a theme's `pmc.yml` pointed at this branch), mention it once at Low.

Why: a deleted feature branch breaks every consumer, and this repo has no CI of its own, so a consumer run is the only test.

Severity: Medium for org feature-branch refs; Low otherwise. Seen in #41, #53, #59.

## Shell in `run:` steps and scripts

### R4. Shellcheck-level defects

In `composites/**/*.sh` and `run:` blocks, flag unquoted variable and array expansions (SC2086, SC2068, SC2046, SC2199), `[ $(grep ...) ]` where `grep -q` is meant (SC2143), and grep or sed parsing of JSON where `jq` (on the runner image) would do. Intentional word splitting needs a `# shellcheck disable=SCxxxx` comment with the reason. In `enforce-pmc-scripts.sh`, git pathspecs must match only the files the loop handles (not every `*.json`, not generated `build/` output).

Why: maintainers run shellcheck by hand during review; nothing runs it automatically.

Severity: Medium when splitting, globbing or an over-broad pathspec changes behavior (paths with spaces, several matches, unrelated files checked); Low otherwise. Seen in #48, #52, #71.

### R5. Batch loops must report every failure and keep going

In loops over PRs or tickets (`stale-prs.yml`, `jira-sync.yml`), flag `curl` or `gh` calls whose failure either aborts the whole step (default `bash -e`), skipping the remaining items, or is swallowed (a pipeline without `pipefail` takes the last command's status; a branch that `continue`s without recording a failure). Capture the output, check the status, record the failure, continue, and exit non-zero at the end if anything failed. Jira calls must print the HTTP status and response body when they fail.

Why: a swallowed failure leaves tickets open while the job shows green; an abort silently skips the rest of the batch.

Severity: Medium. Seen in #73, #75.

## Jira and stale-PR automation

### R6. Jira keys: word boundaries and trusted sources only

Flag key extraction without a left boundary (`PUB-12` must not match inside `SUBPUB-12`, and the open-PR check must not match `XPUB-123`); require `(^|[^A-Za-z0-9])` before the key and a non-digit or end after it. Flag keys not restricted to the configured `project_key`. Flag reading a `jira-key:` marker from comments by any author; trust only `github-actions[bot]` comments and match the full marker.

Why: anyone can comment on a PR. A loose match moves an unrelated ticket to Done or closes it as Won't Do.

Severity: High. Seen in #72, #75.

### R7. Jira payloads and PR lifecycle

In `jira-sync.yml` and `stale-prs.yml`, flag Jira create or transition payloads that hardcode project-specific values (summary prefixes, `customfield_*` ids, the labels or tags field, brand or business-area option values, transition names) instead of taking them as inputs with a documented default, and summaries not capped at 255 characters. For PR-driven ticket flows, check that a PR closed without merging and a label added to an already closed or merged PR are both handled.

Why: Jira's allowed and required fields differ per project and create screen, and these defaults already needed two follow-up fixes; callers in other projects must be able to override them. An unhandled close path leaves tickets open forever.

Severity: Medium. Seen in #72, #73, #74.

### R8. Do not pass unbounded data between steps or jobs

Flag job outputs or step `env:` values that carry whole PR lists, PR bodies or action JSON output (for example `actions/stale`'s `closed-issues-prs`). Pass ids only, or write a file or artifact.

Why: GitHub drops a job output that looks like a secret, and a large env var fails the step with "Argument list too long". Both silently skipped `close-jira-tickets`.

Severity: Medium. Seen in #78, #80.

### R9. Finding the PRs a run just changed

Flag `gh pr list --search` / `gh issue list --search` with date qualifiers (`closed:>=`, `updated:`) used to find items the workflow just changed, and fixed `--limit N` caps. Prefer the REST pulls API with pagination, sorted by `updated`, filtered client-side. Flag loops that close or relabel items while paging the same list without handling the page shift (`actions/stale` reruns its pass for this reason), and changes to the `operations_per_run` default that do not account for about 6 operations per PR.

Why: the search index is eventually consistent and lacks close dates for many PRs (one run closed 148 PRs and 41 reached the Jira job). Closing while paging skips PRs.

Severity: Medium. Seen in #78, #81, #82.

### R10. Job gating must not silently skip or silently run

When a job has `needs:` on a gate job that exposes a status output, it also needs the matching `if: needs.<job>.outputs.<x> == 'true'`. When a cleanup or sync job such as `close-jira-tickets` is gated on an earlier step's output, check how that step can fail, skip or return empty, and make the downstream job either run (`always()` with explicit result checks) or fail loudly.

Why: a missing `if:` ran QAT where it should not run, and three separate stale-PR failures closed PRs while the Jira close job was silently skipped.

Severity: Medium. Seen in #47, #78, #80, #82.

## QAT

### R11. QAT guards and regressions

In `qat.yml`, flag changes that make QAT fail in themes with no QAT configuration or empty `QA_SITE_DOMAIN` / `THEME_NAME`, run a PR against the main QA site instead of its per-branch site, or build `ENVIRONMENT_URL` / `HASH_URL` without lowercasing (the branch name sits in the path, which browsers do not lowercase). When a PR moves or rewrites steps, check that every condition, env var and declared input or secret it removed still exists somewhere, or that no caller still depends on it.

Why: every theme and `pmc-plugins` references this workflow, and two refactors needed same-day follow-up fixes.

Severity: Medium. Seen in #29, #32, #46 and #47, #53 to #56.

## Do not flag

This list comes from repo conventions rather than past reviewer noise.

- `@main` refs to org-owned workflows and actions (this repo's composites, `github-action-wordpress-test-setup`, `pmc-github-actions`). That is the convention, not an unpinned dependency.
- Pre-existing issues in lines the PR does not change, such as unquoted expansions or the `SonarSource/sonarqube-scan-action@master` ref in `unit-tests.yml`.
- The intentional `export $(grep -v '^#' .pmc-scripts | xargs)` with its SC2046 disable in `enforce-pmc-scripts.sh` (#48).
- The PHP, WordPress and Jetpack versions a PR picks for the unit-test matrix or PHPCS. Maintainers choose them, and new WordPress versions start as non-failing jobs (#40, #51).
- Code quality of consumer repos. `linting.yml` (PHP lint, ESLint, enforce-pmc-scripts), `coding-standards.yml` (PHPCS) and `unit-tests.yml` (PHPUnit, Jest, SonarCloud) run in consumer repos only; none of them runs on this repo's PRs, and this repo contains no PHP or JS to check.
- Missing tests in this repo. There is no test harness; ask for consumer-repo proof only as R3 describes.
