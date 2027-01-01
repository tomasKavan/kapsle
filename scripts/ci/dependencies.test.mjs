import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ALLOWED,
  addedDirect,
  addedPackages,
  checkAudit,
  checkBody,
  checkLicenses,
  licenseAllowed,
  lockedLicense,
} from './dependencies.mjs';

test('licenseAllowed handles SPDX expressions', () => {
  assert.ok(licenseAllowed('MIT'));
  assert.ok(licenseAllowed('(MIT OR GPL-3.0)'));
  assert.ok(licenseAllowed('Apache-2.0 AND MIT'));
  assert.ok(licenseAllowed('MPL-2.0'));
  assert.ok(licenseAllowed('CC0-1.0'));
  assert.ok(!licenseAllowed('GPL-3.0'));
  assert.ok(!licenseAllowed('MIT AND GPL-3.0'));
  assert.ok(!licenseAllowed(undefined));
});

const lock = (entries) => ({ packages: { '': {}, ...entries } });

test('addedPackages finds new names and new versions, skips workspace links', () => {
  const base = lock({
    'node_modules/a': { version: '1.0.0', license: 'MIT' },
    'node_modules/@kapsle/ui': { link: true },
  });
  const head = lock({
    'node_modules/a': { version: '1.0.0', license: 'MIT' },
    'node_modules/b': { version: '2.0.0', license: 'GPL-3.0' },
    'node_modules/x/node_modules/a': { version: '2.0.0', license: 'MIT' },
    'node_modules/@kapsle/ui': { link: true },
    'packages/ui': { version: '0.0.0' },
  });
  const added = addedPackages(base, head);
  assert.deepEqual([...added.keys()].sort(), ['a@2.0.0', 'b@2.0.0']);
  assert.deepEqual(checkLicenses(added), [
    `b@2.0.0 has license GPL-3.0, not in ${ALLOWED.join(', ')}`,
  ]);
});

test('checkLicenses accepts an exception only for its exact version and a missing license', () => {
  assert.deepEqual(checkLicenses(new Map([['vaul-vue@0.4.1', null]])), []);
  assert.equal(checkLicenses(new Map([['vaul-vue@0.4.2', null]])).length, 1);
  assert.equal(checkLicenses(new Map([['vaul-vue@0.4.1', 'GPL-3.0']])).length, 1);
  assert.equal(checkLicenses(new Map([['other@0.4.1', null]])).length, 1);
});

test('addedDirect lists gained dependencies, not ours', () => {
  const base = { devDependencies: { a: '~1' } };
  const head = {
    devDependencies: { a: '~1', b: '~2' },
    dependencies: { '@kapsle/ui': '*', c: '~3' },
  };
  assert.deepEqual([...addedDirect(base, head).keys()].sort(), ['b', 'c']);
  assert.deepEqual([...addedDirect(null, { dependencies: { z: '1' } }).keys()], ['z']);
});

test('checkAudit only blames added packages, only high and critical', () => {
  const added = new Map([['b@2.0.0', 'MIT']]);
  const audit = {
    vulnerabilities: {
      b: { name: 'b', severity: 'high' },
      old: { name: 'old', severity: 'critical' },
      c: { name: 'c', severity: 'moderate' },
    },
  };
  assert.deepEqual(checkAudit(audit, added), ['b has a high advisory (npm audit)']);
});

test('checkBody wants why, license and last release per direct dependency', () => {
  const licenses = new Map([['b', 'MIT']]);
  const good =
    '## What\nx\n## Dependencies\n- b — parses frames — MIT — last release 2026-11\n## Checklist\n';
  assert.deepEqual(checkBody(good, ['b'], licenses), []);
  assert.deepEqual(checkBody('## What\nx', ['b'], licenses), [
    'PR body: no line for b in "## Dependencies"',
  ]);
  const bad = '## Dependencies\n- b — parses frames — ISC — sometime\n';
  assert.equal(checkBody(bad, ['b'], licenses).length, 2);
  assert.deepEqual(checkBody('## Dependencies\nnone', [], licenses), []);
});

test('lockedLicense finds a package that was locked before, nested copy first', () => {
  const head = lock({
    'node_modules/a': { version: '1.0.0', license: 'MIT' },
    'packages/ui/node_modules/a': { version: '2.0.0', license: 'ISC' },
  });
  assert.equal(lockedLicense(head, 'package.json', 'a'), 'MIT');
  assert.equal(lockedLicense(head, 'packages/main/package.json', 'a'), 'MIT');
  assert.equal(lockedLicense(head, 'packages/ui/package.json', 'a'), 'ISC');
  assert.equal(lockedLicense(head, 'package.json', 'missing'), null);
});

test('checkAudit fails when there is no report', () => {
  const failed = { message: 'ECONNREFUSED', error: {} };
  assert.deepEqual(checkAudit(failed, new Map()), [
    'npm audit gave no report (ECONNREFUSED): re-run the job',
  ]);
  assert.equal(checkAudit({}, new Map()).length, 1);
  assert.deepEqual(checkAudit({ vulnerabilities: {} }, new Map()), []);
});
