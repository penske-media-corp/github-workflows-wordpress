import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, lstatSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function need(key: string) {
  const value = process.env[key];
  if (!value) throw Error('Missing ' + key);
  return value;
}
export function flag(key: string) {
  if (process.env[key] === '') return false;
  const raw = need(key);
  if (!['true', 'false'].includes(raw)) throw Error('Bad ' + key);
  return raw === 'true';
}
export function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}
export function summary(line: string) {
  appendFileSync(need('GITHUB_STEP_SUMMARY'), line + '\n');
}
export function directory(root: string, path: string, create = false) {
  let dir = resolve(root);
  for (const part of path.split('/')) {
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(part)) throw Error('Unsafe directory segment');
    dir = join(dir, part);
    if (create && !lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir);
    if (!lstatSync(dir).isDirectory()) throw Error('Directory is a symlink or file');
  }
  return dir;
}
export function vipPath(dir: string) {
  if (!/^(themes\/(vip\/)?[a-z0-9_-]+|plugins(\/[a-z0-9_-]+)?|client-mu-plugins)$/.test(dir))
    throw Error('Bad destination_directory');
  return dir;
}
export function protectedNames(raw: string) {
  const names = raw.split('|').filter(Boolean);
  if (names.some((s) => !/^[a-z0-9_][a-z0-9_.-]*$/i.test(s)))
    throw Error('Bad protected_directories');
  return names.join('|');
}
const library = join(import.meta.dirname, 'vip-sync-lib.sh');
function shell(args: string[], protectedDirs: string = '') {
  // Fixed program, with paths and patterns passed as positional parameters only.
  return execFileSync('bash', args, {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, EXCLUDE_DIRECTORIES: protectedDirs },
  });
}
export function project(
  source: string,
  dest: string,
  options: {
    protected?: string;
    staging?: boolean;
    gold?: boolean;
    scoped?: boolean;
    excludeInstructions?: boolean;
  } = {},
) {
  const root = process.cwd();
  const from = directory(root, source);
  const target = directory(root, 'dest/' + vipPath(dest), true);
  const ignore = lstatSync(join(from, '.production-ignore'), { throwIfNoEntry: false });
  if (ignore && !ignore.isFile()) throw Error('Unsafe .production-ignore');
  const names = protectedNames(options.protected ?? '');
  for (const name of (names || 'do-not-deploy').split('|')) {
    if (
      lstatSync(join(target, name), { throwIfNoEntry: false })?.isSymbolicLink() ||
      lstatSync(join(root, 'tmp_' + name), { throwIfNoEntry: false })
    )
      throw Error('Unsafe protected directory or occupied backup path');
  }
  const extras: string[] = [];
  if (options.scoped) extras.push('--checksum');
  if (options.excludeInstructions) {
    for (const name of [
      '[Aa][Gg][Ee][Nn][Tt][Ss].[Mm][Dd]',
      '[Cc][Ll][Aa][Uu][Dd][Ee].[Mm][Dd]',
      '.[Cc][Ll][Aa][Uu][Dd][Ee]',
      '.[Cc][Uu][Rr][Ss][Oo][Rr]',
    ])
      extras.push('--exclude=' + name);
  }
  if (options.gold) {
    for (const plugin of [
      'wordpress-social-login',
      'gd-bbpress-tools',
      'buddypress',
      'buddypress-messages-spam-blocker',
      'bbpress',
      'force-strong-passwords',
      'buddypress-vip-go',
    ])
      extras.push('--filter', 'protect /' + plugin + '/');
  }
  const exclude = options.staging && dest === 'plugins' ? 'pmc-plugins' : '';
  // pmc-jenkins-scripts shifts twice for an empty third argument. Supply an already excluded path when passing flags.
  const sync = String.raw`set -eo pipefail
source "$1"
root="$2"; dir="$3"; src="$4"; dst="$5"; preserve="$6"; extra="$7"; shift 7
if [[ "$preserve" == yes ]]; then exclude_plugins "$root" dest "$dir"; fi
rsync_repo_files "$src" "$dst" "$extra" "$@"
if [[ "$preserve" == yes ]]; then restore_plugins "$root" dest "$dir"; fi`;
  const preserve = options.staging ? 'no' : 'yes';
  shell(
    [
      '-c',
      sync,
      'vip',
      library,
      root,
      dest,
      from,
      target,
      preserve,
      exclude || '/.git/',
      ...extras,
    ],
    names,
  );
}
export function attribution(path: string) {
  return shell([
    '-c',
    'set -eo pipefail\nsource "$1"\nsetup_git_committer "$2" "$3" "${@:4}"\nprintf "%s by %s" "$REVISION" "$AUTHOR"',
    'vip',
    library,
    resolve('source'),
    resolve('dest'),
    ...(path === '.' ? [] : [path]),
  ]);
}
export function finish(
  branch: string,
  paths: string[],
  message: string,
  dry: boolean,
  attempts: number,
  verify = () => true,
) {
  const dest = resolve('dest');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(branch)) throw Error('Bad destination branch');
  git(dest, 'add', '--all', '--', ...paths);
  const changes = git(dest, 'diff', '--cached', '--name-status');
  if (dry) {
    summary('Dry run. ' + (changes ? 'See the staged diff.' : 'No changes.'));
    console.log(git(dest, 'diff', '--cached', '--stat'));
    return changes;
  }
  if (!changes) {
    summary('No changes to commit.');
    return '';
  }
  const email = need('GIT_EMAIL');
  if (!/^[^\s<>]+@[^\s<>]+$/.test(email)) throw Error('Bad GIT_EMAIL');
  // Pass even the committer address through the environment.
  Object.assign(process.env, {
    GIT_AUTHOR_NAME: 'pmcvipgo-sync',
    GIT_COMMITTER_NAME: 'pmcvipgo-sync',
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_EMAIL: email,
  });
  let base = git(dest, 'rev-parse', 'HEAD');
  git(dest, 'commit', '-m', message);
  for (let i = 0; i < attempts; i++) {
    if (!verify()) {
      summary('A newer source revision superseded this run.');
      return '';
    }
    const ref = 'refs/heads/' + branch;
    const result = spawnSync('git', ['push', 'origin', 'HEAD:' + ref], {
      cwd: dest,
      stdio: 'pipe',
    });
    if (result.status === 0) {
      summary('Pushed ' + git(dest, 'rev-parse', 'HEAD'));
      return changes;
    }
    if (i + 1 === attempts) break;
    // Fetch only the new commits down to our existing shallow boundary.
    git(dest, 'fetch', '--no-tags', 'origin', ref);
    const remote = git(dest, 'rev-parse', 'FETCH_HEAD');
    if (remote === base || git(dest, 'diff', '--name-only', base, remote, '--', ...paths))
      throw Error('Push failed or another writer changed the target');
    git(dest, 'merge-base', '--is-ancestor', base, remote);
    git(dest, 'rebase', remote);
    base = remote;
  }
  throw Error('VIP push retry exhausted');
}
if (import.meta.main) {
  const preview = flag('DRY_RUN');
  const source = need('SOURCE'),
    dest = vipPath(need('DESTINATION'));
  if (preview)
    console.log('Would sync', source, 'to', dest, protectedNames(process.env.PROTECTED ?? ''));
  else project(source, dest, { protected: process.env.PROTECTED });
}
