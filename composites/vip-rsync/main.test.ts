import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { directory, finish, project, protectedNames } from './main.ts';

test('the pmc-jenkins-scripts helper bytes match b35c291 with only the optional attribution path extension', () => {
  const original = readFileSync(new URL('./vip-sync-lib.sh', import.meta.url), 'utf8').split(
    'function rsync_repo_files',
  )[1];
  const bytes = 'function rsync_repo_files' + original.replaceAll(' -- "${@:3}"', '');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    'e1d3fbb10c6c2b871ca2f2a34d8f4ea8097d1c0648eab910638b5b374939de57',
  );
});
test('preservation accepts the trailing separator from plugin callers but blocks traversal', () => {
  assert.equal(protectedNames('pmc-plugins|'), 'pmc-plugins');
  assert.throws(() => protectedNames('x|../other'), /protected_directories/);
});
test('local projection deletes stale files, keeps compiled assets, and refuses directory symlinks', () => {
  const root = mkdtempSync(join(tmpdir(), 'vip-'));
  const old = process.cwd();
  try {
    process.chdir(root);
    mkdirSync('source');
    mkdirSync('dest/themes/example', { recursive: true });
    symlinkSync('example', 'dest/themes/alias');
    assert.throws(() => directory('.', 'dest/themes/alias'), /symlink/);
    writeFileSync('dest/themes/example/stale', '');
    for (const name of [
      'style.css',
      'theme.php',
      'a.scss',
      'version-hash',
      'custom.txt',
      'clAUde.md',
    ])
      writeFileSync('source/' + name, 'data');
    writeFileSync('source/.production-ignore', 'custom.txt\n');
    project('source', 'themes/example', { scoped: true });
    assert.deepEqual(readdirSync('dest/themes/example').sort(), [
      'clAUde.md',
      'style.css',
      'theme.php',
    ]);
    project('source', 'themes/example', { scoped: true, excludeInstructions: true });
    assert.deepEqual(readdirSync('dest/themes/example').sort(), ['style.css', 'theme.php']);
  } finally {
    process.chdir(old);
    rmSync(root, { recursive: true, force: true });
  }
});

test('a rejected push retries only after an unrelated fast-forward and rechecks freshness', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vip-race-'));
  const saved = { ...process.env };
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    process.env = saved;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.GITHUB_STEP_SUMMARY = join(root, 'summary');
  process.env.GIT_EMAIL = 'sync@example.invalid';
  const operations: string[] = [];
  let conflicting = false;
  let rejected = true;
  t.mock.method(childProcess, 'execFileSync', (cmd: string, args: string[]) => {
    assert.equal(cmd, 'git');
    const [op, arg] = args;
    if (op === 'rev-parse') return arg === 'FETCH_HEAD' ? 'remote' : 'base';
    if (op === 'diff') {
      if (arg === '--cached') return 'M\tplugins/example/file';
      assert.deepEqual(args.slice(2), ['base', 'remote', '--', 'plugins/example']);
      return conflicting ? 'plugins/example/file' : '';
    }
    if (op === 'fetch' || op === 'merge-base' || op === 'rebase') operations.push(args.join(' '));
    return '';
  });
  t.mock.method(childProcess, 'spawnSync', (cmd: string, args: string[]) => {
    assert.equal(cmd, 'git');
    assert.deepEqual(args, ['push', 'origin', 'HEAD:refs/heads/master']);
    operations.push('push');
    const status = rejected ? 1 : 0;
    rejected = false;
    return { status };
  });
  syncBuiltinESMExports();
  const run = () =>
    finish('master', ['plugins/example'], 'sync', false, 2, () => {
      operations.push('verify');
      return true;
    });
  assert.equal(run(), 'M\tplugins/example/file');
  assert.deepEqual(operations, [
    'verify',
    'push',
    'fetch --no-tags origin refs/heads/master',
    'merge-base --is-ancestor base remote',
    'rebase remote',
    'verify',
    'push',
  ]);
  operations.length = 0;
  rejected = conflicting = true;
  assert.throws(run, /another writer changed the target/);
  assert.deepEqual(operations, ['verify', 'push', 'fetch --no-tags origin refs/heads/master']);
});
