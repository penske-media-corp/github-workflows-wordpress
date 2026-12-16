import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { scope } from './main.ts';

test('source and destination must name the same theme in either VIP layout', () => {
  assert.equal(scope('themes/pmc-example', 'themes/vip/pmc-example'), true);
  assert.equal(scope('.', 'plugins/pmc-plugins'), false);
  assert.throws(() => scope('themes/pmc-example', 'themes/other'), /mismatched/);
  assert.throws(() => scope('.', 'themes/../../.git'), /destination/);
});

test('production validates event, enablement and immutable source before releasing checkout', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vip-validation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = join(root, 'result');
  const repo = 'penske-media-corp/pmc-plugins';
  const sha = 'a'.repeat(40);
  function validate(overrides: NodeJS.ProcessEnv, error?: RegExp) {
    writeFileSync(out, '');
    const result = spawnSync(process.execPath, [join(import.meta.dirname, 'main.ts'), 'validate'], {
      env: {
        PRIVATE: 'true',
        GITHUB_REPOSITORY: repo,
        GITHUB_SHA: sha,
        GITHUB_EVENT_NAME: 'push',
        GITHUB_REF: 'refs/heads/main',
        GITHUB_OUTPUT: out,
        SOURCE_REPO: repo,
        SOURCE_REF: sha,
        SOURCE_PATH: '.',
        REPO: 'wpcomvip/pmc-example',
        BRANCH: 'master',
        DIRECTORY: 'plugins/pmc-plugins',
        DRY_RUN: '',
        LATEST: '',
        EXCLUDE_INSTRUCTIONS: 'false',
        ...overrides,
      },
      encoding: 'utf8',
    });
    assert.equal(result.status, error ? 1 : 0, result.stderr);
    if (error) assert.match(result.stderr, error);
    assert.equal(readFileSync(out, 'utf8'), error ? '' : 'ready=true\n');
  }
  validate({}, /VIP_PROD_SYNC_ENABLED is closed/);
  validate({ ENABLED: 'true' });
  validate({ DRY_RUN: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch' });
  validate({ ENABLED: 'true', PRIVATE: 'false' }, /private PMC/);
  validate({ ENABLED: 'true', GITHUB_REF: 'refs/heads/other' }, /on main/);
  validate({ ENABLED: 'true', GITHUB_EVENT_NAME: 'pull_request' }, /push or dispatch/);
  validate({ ENABLED: 'true', SOURCE_REF: 'main' }, /source_ref/);
  validate({ ENABLED: 'true', SOURCE_REPO: 'penske-media-corp/other' }, /source_repository/);
  validate({ ENABLED: 'true', SOURCE_REF: 'b'.repeat(40) }, /triggering main revision/);
  validate({ ENABLED: 'true', DRY_RUN: 'no' }, /Bad DRY_RUN/);
});
