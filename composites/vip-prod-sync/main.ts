import { appendFileSync, lstatSync } from 'node:fs';
import {
  attribution,
  directory,
  finish,
  flag,
  git,
  need,
  project,
  protectedNames,
  summary,
  vipPath,
} from '../vip-rsync/main.ts';

export function scope(source: string, dest: string) {
  vipPath(dest);
  if (source === '.') return false;
  if (
    !/^themes\/pmc-[a-z0-9-]+$/.test(source) ||
    ![source, source.replace('themes/', 'themes/vip/')].includes(dest)
  )
    throw Error('Bad source_directory or mismatched destination_directory');
  return true;
}
function latest(path: string) {
  git('source', 'fetch', '--no-tags', 'origin', 'refs/heads/main');
  const last = (rev: string) => git('source', 'log', '-1', '--format=%H', rev, '--', path);
  return (
    last('FETCH_HEAD') === last('HEAD') &&
    !git('source', 'diff', '--name-only', 'HEAD', 'FETCH_HEAD', '--', path)
  );
}
function main() {
  if (
    process.env.PRIVATE !== 'true' ||
    !need('GITHUB_REPOSITORY').startsWith('penske-media-corp/') ||
    !['push', 'workflow_dispatch'].includes(need('GITHUB_EVENT_NAME')) ||
    need('GITHUB_REF') !== 'refs/heads/main'
  )
    throw Error('VIP production sync requires a private PMC push or dispatch on main');
  const path = need('SOURCE_PATH'),
    dest = need('DIRECTORY'),
    branch = need('BRANCH'),
    repo = need('SOURCE_REPO');
  const dry = flag('DRY_RUN'),
    guard = flag('LATEST'),
    scoped = scope(path, dest);
  const excludeInstructions = flag('EXCLUDE_INSTRUCTIONS');
  const protect = protectedNames(process.env.PROTECTED ?? '');
  if (
    !/^wpcomvip\/[a-z0-9-]+$/.test(need('REPO')) ||
    !['master', 'production', 'main'].includes(branch)
  )
    throw Error('Bad VIP target');
  if (repo !== need('GITHUB_REPOSITORY') || !/^[a-f0-9]{40}$/.test(need('SOURCE_REF')))
    throw Error('Bad source_repository or source_ref');
  if (!dry && process.env.ENABLED !== 'true') throw Error('VIP_PROD_SYNC_ENABLED is closed');
  if (!dry && need('SOURCE_REF') !== need('GITHUB_SHA'))
    throw Error('Only the triggering main revision can be deployed');
  if (process.argv[2] === 'validate') {
    console.log('Validated', repo, path, 'to', dest, dry ? 'preview' : 'sync');
    appendFileSync(need('GITHUB_OUTPUT'), 'ready=true\n');
    return;
  }
  if (process.argv[2] !== 'sync') throw Error('Expected validate or sync');
  if (git('source', 'rev-parse', 'HEAD') !== need('SOURCE_REF'))
    throw Error('Source checkout mismatch');
  const verify = () => !guard || latest(path);
  if (!verify()) return summary('Skipped stale source revision.');
  const source = scoped ? 'source/' + path : 'source';
  if (scoped) {
    const dir = directory('.', source);
    git('source', 'ls-files', '--error-unmatch', '--', path + '/style.css');
    if (!lstatSync(dir + '/style.css').isFile()) throw Error('Missing regular source style.css');
  }
  project(source, dest, { scoped, protected: protect, excludeInstructions });
  if (scoped && !lstatSync('dest/' + dest + '/style.css').isFile())
    throw Error('Missing projected style.css');
  const label = repo + ':' + need('GITHUB_REF_NAME') + (scoped ? ' ' + path : '');
  finish(
    branch,
    [dest],
    'Sync from ' + label + ' for revision ' + attribution(path),
    dry,
    scoped ? 3 : 2,
    verify,
  );
}
if (import.meta.main) main();
