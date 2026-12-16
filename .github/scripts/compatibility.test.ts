import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// Use the hosted runner's Ruby YAML reader only in CI. Never evaluate workflow expressions as code.
function yaml(path: string) {
  const input = readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
  return JSON.parse(
    execFileSync(
      'ruby',
      ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.safe_load(STDIN.read))'],
      { input, encoding: 'utf8' },
    ),
  );
}
function legacy(condition: string, mode = '') {
  // Only the two reviewed legacy predicates are supported. Unknown conditions fail the check.
  const match = condition.match(
    /^(?:\$\{\{ )?vars\.PMCQA_DEPLOY_MODE != '([^']+)'(?: && github\.repository != '([^']+)' \}\})?$/,
  );
  assert.ok(match, condition);
  return mode.toLowerCase() !== match[1] && match[2] !== 'penske-media-corp/pmc-variety-2020';
}
test('the pmc-plugins main call reaches the original sync with only the pmc-jenkins-scripts revision pinned', (t) => {
  const path = 'composites/sync-vip-prod/action.yml';
  const file = readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
  const pin = '        ref: b35c291204ad445877d6f3c094eb47aea51dc4eb\n';
  assert.ok(file.includes(pin));
  // Source at 0735132. This also covers checkout order, the write path and both Slack conditions.
  assert.equal(
    createHash('sha256').update(file.replace(pin, '')).digest('hex'),
    '845b87040351236e5a4dd6d74b845929354f896f7a2853e3c72d548d08d88df8',
  );
  const action = yaml(path);
  const checkout = action.runs.steps.find(
    (step: { name: string }) => step.name === 'Check out utility scripts',
  );
  assert.equal(checkout.with.ref, 'b35c291204ad445877d6f3c094eb47aea51dc4eb');
  const sync = action.runs.steps.find((step: { name: string }) => step.name === 'Sync files');
  const root = mkdtempSync(join(tmpdir(), 'legacy-sync-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'dest/plugins/pmc-plugins'), { recursive: true });
  mkdirSync(join(root, 'jenkins-scripts/bin'), { recursive: true });
  writeFileSync(
    join(root, 'jenkins-scripts/bin/functions.sh'),
    [
      'exclude_plugins() { :; }',
      'restore_plugins() { :; }',
      'setup_git_committer() { :; }',
      'rsync_repo_files() { echo "$1 -> $2"; }',
    ].join('\n'),
  );
  const script = sync.run
    .replaceAll('${{ inputs.destination_directory }}', 'plugins/pmc-plugins')
    .replaceAll('${{ inputs.protected_directories }}', '')
    .replaceAll('${{ inputs.GIT_EMAIL }}', '')
    .replaceAll('${{ github.repository }}', 'penske-media-corp/pmc-plugins')
    .replaceAll('${{ github.ref_name }}', 'main')
    .replaceAll('${{ inputs.destination_branch }}', 'master');
  const log = execFileSync('/bin/bash', ['-e'], {
    cwd: root,
    env: { GITHUB_WORKSPACE: root, PATH: root },
    encoding: 'utf8',
    input: 'git() { case "$3" in config|add|status) return 0;; *) exit 1;; esac; }\n' + script,
  });
  assert.equal(
    log,
    root + '/source -> ' + root + '/dest/plugins/pmc-plugins\nNo changes to commit\n',
  );
});
test('the opt-in action reports validation failures even before checkout and suppresses dry-run alerts', () => {
  const steps = yaml('composites/vip-prod-sync/action.yml').runs.steps;
  const alert = steps.find((step: { uses?: string }) => step.uses?.startsWith('slackapi/'));
  assert.equal(alert.if, "failure() && inputs.dry_run != 'true' && inputs.SLACK_WEBHOOK_URL != ''");
  assert.equal(alert.env.SLACK_WEBHOOK_URL, '${{ inputs.SLACK_WEBHOOK_URL }}');
});
test('an unchanged theme validates and calls the same pmc-github-actions Jenkins workflow with only its original secret', () => {
  const jobs = yaml('.github/workflows/pmc-qa-vip-go.yml').jobs;
  const check = jobs['validate-inputs'];
  assert.equal(check.if, undefined);
  execFileSync('/bin/bash', ['-e'], {
    input: check.steps[0].run,
    env: { THEME_NAME: 'pmc-variety-2020' },
  });
  const job = jobs.jenkins;
  assert.equal(job.needs, 'validate-inputs');
  assert.equal(legacy(job.if), true);
  assert.equal(legacy(job.if, 'jenkins'), true);
  assert.equal(legacy(job.if, 'other'), true);
  assert.equal(legacy(job.if, 'gha'), false);
  assert.equal(
    job.uses,
    'penske-media-corp/pmc-github-actions/.github/workflows/pmc-qa-vip-go.yml@main',
  );
  assert.deepEqual(job.with, { THEME_NAME: '${{ inputs.THEME_NAME }}' });
  assert.deepEqual(job.secrets, { JENKINS_BUILD_TOKEN: '${{ secrets.JENKINS_BUILD_TOKEN }}' });
  assert.match(
    jobs.direct.if,
    /^vars\.PMCQA_DEPLOY_ENABLED == 'true' && vars\.PMCQA_DEPLOY_MODE == 'gha' &&/,
  );
});
test('legacy QAT runs independently of the direct planner and sends existing branch and main URLs to Checkly', (t) => {
  const jobs = yaml('.github/workflows/qat.yml').jobs;
  const job = jobs.qat;
  assert.equal(job.needs, undefined);
  assert.equal(legacy(job.if), true);
  assert.equal(legacy(job.if, 'jenkins'), true);
  assert.equal(legacy(job.if, 'gha'), false);
  assert.match(
    jobs.plan.if,
    /^vars\.PMCQA_DEPLOY_ENABLED == 'true' && vars\.PMCQA_DEPLOY_MODE == 'gha' &&/,
  );
  assert.equal(
    job.steps[2].uses,
    'penske-media-corp/pmc-github-actions/actions/tests/checkly@main',
  );
  assert.equal(job.steps[2].with.HASH_URL, '${{ env.HASH_URL }}');
  const root = mkdtempSync(join(tmpdir(), 'legacy-qat-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [head, prefix, tree] of [
    ['feature/A_B.2', 'a_b.2.', 'wp-content-vipgo-sites/a_b.2'],
    ['', '', 'wp-content-vipgo'],
  ]) {
    const out = join(root, 'env-' + prefix);
    execFileSync('/bin/bash', ['-e'], {
      input: job.steps[1].run,
      env: {
        GITHUB_ENV: out,
        GITHUB_HEAD_REF: head,
        GITHUB_REF: head ? 'refs/pull/1/merge' : 'refs/heads/main',
        THEME_NAME: 'pmc-variety-2020',
        QA_SITE_DOMAIN: 'example.invalid',
      },
    });
    const url = 'https://' + prefix + 'example.invalid';
    assert.equal(
      readFileSync(out, 'utf8'),
      `ENVIRONMENT_URL=${url}\nHASH_URL=${url}/${tree}/themes/vip/pmc-variety-2020/version-hash\n`,
    );
  }
});
