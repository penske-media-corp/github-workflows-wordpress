# Bugbot review: github-workflows-wordpress

This public repo holds PMC's reusable GitHub Actions workflows (`.github/workflows/*.yml`, all triggered only by `workflow_call`) and composite actions (`composites/<name>/action.yml`). Theme repos and `pmc-plugins` call them at `@main`, so a merge reaches every consumer on its next run, and no CI runs on this repo's own PRs. Prioritize, in order: changes that break callers, failure handling in the Jira and stale-PR automation, and refs or guards that fail in consumer repos.

## Always read

- [Review guidance](bugbot/review-guidance.md): the repo-wide rules (R1 to R11) and the "Do not flag" calibration.

## Scope

- Nothing here is vendored or generated. Review `.github/workflows/`, `composites/`, `templates/` and `README.md`.
- `composites/sync-vip-prod/slack-payload.json` is a Slack message template. Report only changes that break it (invalid JSON, a placeholder the action no longer sets), not wording.
- Agent instruction files are not code: `.claude/rules/**`, `.cursor/rules/**` and `.codex/config.toml` are generated from `.agents/rules/`, and `.oat/**` is workflow tooling. Do not review them as code.

## Reference docs (not loaded automatically)

- `README.md`: caller-facing docs. Its "Stale PRs" section defines the `STALE_PRS_LIVE` dry-run switch, the `operations_per_run` budget and the re-dispatch contract. Read it when a PR touches `stale-prs.yml` or `templates/pmc-stale-prs.yml`.
- `templates/*.yml`: caller examples (`pmc.yml`, `pmc-stale-prs.yml`, `vip-go-sync-prod.yml`). Read them when a PR changes a workflow's or composite's inputs or secrets (rule R2).
