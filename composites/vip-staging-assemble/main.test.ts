import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseRef, layout, validate } from './main.ts';
const refs =
  'ref: refs/heads/main\tHEAD\n' +
  'a'.repeat(40) +
  '\trefs/heads/main\n' +
  'b'.repeat(40) +
  '\trefs/heads/feature/Team/a.b';
test('full literal refs match case-insensitively and a missing trigger never falls back', () => {
  assert.equal(chooseRef(refs, 'feature/team/A.B', true).sha, 'b'.repeat(40));
  assert.throws(() => chooseRef(refs, 'feature/Team/axb', true), /missing/);
  assert.deepEqual(chooseRef(refs, 'feature/other', false), {
    sha: 'a'.repeat(40),
    ref: 'main',
    fallback: true,
  });
});
test('assembly refuses an allowlisted production branch before destination checkout', () => {
  assert.throws(
    () =>
      validate(
        {
          vip_repo: 'wpcomvip/pmc-example',
          slot: 'MASTER',
          slots: ['MASTER'],
          branch: 'main',
          sources: [],
          trigger: '',
          before: '',
          after: '',
          base: '',
          pins: {},
        },
        false,
      ),
    /Unsafe VIP slot/,
  );
});
test('the presence of a legacy theme controls optional parent locations', () => {
  assert.equal(layout('pmc-example', true)[4], 'themes/vip/pmc-core-v2');
  assert.equal(layout('pmc-example', false)[5], 'themes/pmc-summits');
});
