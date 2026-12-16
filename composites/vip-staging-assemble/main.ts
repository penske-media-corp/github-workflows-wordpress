import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { finish, flag, git, need, project, summary } from '../vip-rsync/main.ts';
type Source = { repo: string; slug: string; path: string };
type Plan = {
  vip_repo: string;
  slot: string;
  slots: string[];
  branch: string;
  sources: Source[];
  trigger: string;
  before: string;
  after: string;
  base: string;
  pins: Record<string, string>;
};
const sha = (s: string) => /^[a-f0-9]{40}$/.test(s);
export function validate(p: Plan, dry: boolean) {
  if (
    !/^wpcomvip\/pmc-[a-z0-9-]+$/.test(p.vip_repo) ||
    !Array.isArray(p.slots) ||
    !p.slots.includes(p.slot) ||
    !/^[a-z0-9][a-z0-9._-]*$/i.test(p.slot) ||
    /^(main|master|production)$/i.test(p.slot) ||
    /\.\.|\.lock$|\.$/.test(p.slot)
  )
    throw Error('Unsafe VIP slot');
  if (
    !/^(main|master|feature\/[A-Za-z0-9._/-]+)$/.test(p.branch) ||
    /(^|\/)\.|\/\/|\.\.|\.lock(\/|$)|[/.]$/.test(p.branch)
  )
    throw Error('Unsafe branch');
  const expected = [
    'pmc-vip-go-plugins',
    'pmc-plugins',
    'pmc-vip-client-mu-plugins',
    'pmc-core-v2',
    'pmc-summits',
  ];
  if (p.sources.length !== 6 || expected.some((slug, i) => slug !== p.sources[i + 1].slug))
    throw Error('Invalid components');
  for (const s of p.sources) {
    if (
      !/^pmc-[a-z0-9-]+$/.test(s.slug) ||
      (s.path === '.'
        ? s.repo !== 'penske-media-corp/' + s.slug
        : s.repo !== 'penske-media-corp/pmc-themes' || s.path !== 'themes/' + s.slug)
    )
      throw Error('Unsafe source');
    if (p.base && (!dry || !sha(p.base) || !sha(p.pins[s.repo])))
      throw Error('Invalid shadow plan');
  }
  if (
    (p.before || p.after || p.trigger === 'penske-media-corp/pmc-themes') &&
    !(sha(p.before) && sha(p.after))
  )
    throw Error('Invalid compare SHAs');
}
export function chooseRef(refs: string, branch: string, required: boolean) {
  const entries = refs.split('\n').map((s) => s.split('\t'));
  const fallback = entries
    .find(([v, k]) => v.startsWith('ref: refs/heads/') && k === 'HEAD')?.[0]
    .slice(5);
  const matches = entries.filter(
    ([, k]) => k?.toLowerCase() === 'refs/heads/' + branch.toLowerCase(),
  );
  if (matches.length > 1) throw Error('Ambiguous source branch');
  if (required && !matches.length) throw Error('Trigger branch missing');
  const chosen = matches[0] ?? entries.find(([, k]) => k && k === fallback);
  if (!chosen || !sha(chosen[0]) || !/^refs\/heads\/[A-Za-z0-9._/-]+$/.test(chosen[1]))
    throw Error('Cannot resolve branch');
  return { sha: chosen[0], ref: chosen[1].slice(11), fallback: !matches.length };
}
function sourceGit(dir: string, ...args: string[]) {
  const config = {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.' + need('GITHUB_SERVER_URL') + '/.extraheader',
    GIT_CONFIG_VALUE_0:
      'AUTHORIZATION: basic ' +
      Buffer.from('x-access-token:' + need('SOURCE_READ_TOKEN')).toString('base64'),
  };
  try {
    Object.assign(process.env, config);
    return git(dir, ...args);
  } finally {
    for (const name of Object.keys(config)) delete process.env[name];
  }
}
function remote(repo: string) {
  return need('GITHUB_SERVER_URL') + '/' + repo + '.git';
}
function relevant(p: Plan, sources: Source[]) {
  if (!p.trigger) return true;
  const affected = sources.filter((s) => s.repo === p.trigger);
  if (!affected.length) return false;
  if (affected.some((s) => s.path === '.')) return true;
  // Full Git comparison avoids the REST compare file cap.
  mkdirSync('compare');
  git('compare', 'init', '-q');
  sourceGit('compare', 'fetch', '--no-tags', '--depth=1', remote(p.trigger), p.before, p.after);
  return !!git(
    'compare',
    'diff',
    '--name-only',
    p.before,
    p.after,
    '--',
    ...affected.map((s) => s.path),
  );
}
async function shadow(p: Plan, message: string) {
  if (!p.base) return '';
  for (let attempt = 0; attempt < 60; attempt++) {
    git('dest', 'fetch', '--no-tags', 'origin', 'refs/heads/' + p.slot);
    git('dest', 'merge-base', '--is-ancestor', p.base, 'FETCH_HEAD');
    const log = git(
      'dest',
      'log',
      '--first-parent',
      '--format=%H%x09%an%x09%s',
      p.base + '..FETCH_HEAD',
    );
    const matches = log
      .split('\n')
      .filter((line) => line.slice(41) === 'pmcvipgo-sync\t' + message);
    if (matches.length > 1) throw Error('Ambiguous Jenkins commit');
    if (matches.length === 1) {
      const hash = matches[0].slice(0, 40);
      git('dest', 'checkout', '--detach', hash + '^');
      return git('dest', 'rev-parse', hash + '^{tree}');
    }
    await sleep(10000);
  }
  throw Error('No matching Jenkins commit. Check for a no-op before counting a shadow failure.');
}
export function layout(slug: string, legacy: boolean) {
  const base = legacy ? 'themes/vip/' : 'themes/';
  return [
    base + slug,
    'plugins',
    'plugins/pmc-plugins',
    'client-mu-plugins',
    base + 'pmc-core-v2',
    base + 'pmc-summits',
  ];
}
async function main() {
  need('DRY_RUN'); // An empty preview flag must never authorize a staging push.
  const dry = flag('DRY_RUN');
  const p: Plan = JSON.parse(need('PLAN'));
  validate(p, dry);
  if (process.argv[2] === 'validate') {
    if (
      need('PRIVATE') !== 'true' ||
      need('EVENT') !== 'workflow_dispatch' ||
      need('GITHUB_REF') !== 'refs/heads/main'
    )
      throw Error('Requires a private main dispatch');
    appendFileSync(need('GITHUB_OUTPUT'), 'repo=' + p.vip_repo + '\nslot=' + p.slot + '\n');
    return;
  }
  if (process.argv[2] !== 'assemble') throw Error('Bad operation');
  const theme = p.sources[0];
  const message = 'Sync codes from ' + theme.slug + ' branch ' + p.branch + ' to ' + p.slot;
  const tree = await shadow(p, message);
  const paths = layout(theme.slug, existsSync('dest/themes/vip/' + theme.slug));
  const active = p.sources.filter((_, i) => i < 4 || existsSync('dest/' + paths[i]));
  if (!relevant(p, active)) return summary('Unrelated trigger or path. No slot changes.');
  const cache = new Map<string, ReturnType<typeof chooseRef>>();
  const destinations: string[] = [];
  for (const s of active) {
    const i = p.sources.indexOf(s);
    const dir = 'input-' + i;
    const info =
      cache.get(s.repo) ??
      chooseRef(
        sourceGit('.', 'ls-remote', '--symref', remote(s.repo), 'HEAD', 'refs/heads/*'),
        p.branch,
        p.trigger === s.repo,
      );
    cache.set(s.repo, info);
    const revision = p.base ? p.pins[s.repo] : info.sha;
    if (s.repo === p.trigger && p.after && revision !== p.after)
      throw Error('Superseded trigger SHA');
    mkdirSync(dir);
    git(dir, 'init', '-q');
    git(dir, 'remote', 'add', 'origin', remote(s.repo));
    if (s.path !== '.') {
      git(dir, 'config', 'remote.origin.promisor', 'true');
      git(dir, 'config', 'remote.origin.partialclonefilter', 'blob:none');
      git(dir, 'sparse-checkout', 'set', '--cone', s.path);
    }
    sourceGit(
      dir,
      'fetch',
      '--no-tags',
      '--depth=1',
      ...(s.path === '.' ? [] : ['--filter=blob:none']),
      'origin',
      revision,
    );
    sourceGit(dir, 'checkout', '--detach', revision);
    const from = s.path === '.' ? dir : dir + '/' + s.path;
    summary(
      '- ' +
        s.repo +
        ' ' +
        s.path +
        ' ' +
        info.ref +
        ' ' +
        revision +
        (info.fallback ? ' (default branch fallback)' : '') +
        (p.base ? ' (shadow pin)' : ''),
    );
    project(from, paths[i], {
      staging: true,
      gold: i === 1 && p.vip_repo === 'wpcomvip/pmc-goldderby',
    });
    destinations.push(paths[i]);
  }
  const diff = finish(p.slot, destinations, message, dry, 2);
  if (dry) {
    const file = join(need('RUNNER_TEMP'), 'vip-diff.txt');
    writeFileSync(file, diff + '\n');
    appendFileSync(need('GITHUB_OUTPUT'), 'diff=' + file + '\n');
    if (tree) {
      const actual = git('dest', 'write-tree');
      summary('Jenkins tree ' + tree + ' / assembled tree ' + actual);
      if (tree !== actual) throw Error('Shadow tree mismatch');
      summary('Shadow tree matches Jenkins.');
    }
  }
}
if (import.meta.main) await main();
