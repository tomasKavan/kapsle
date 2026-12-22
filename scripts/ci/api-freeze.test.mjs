import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkApiChangeIssue,
  entryPoints,
  parseApiChange,
  removedApiLines,
} from './api-freeze.mjs';

test('every exported subpath gets a report of its own', () => {
  const types = (p) => ({ types: p, default: p });
  const exports = { '.': types('./a.d.ts'), './testing/contract': types('./b.d.ts') };
  assert.deepEqual(entryPoints('sdk', exports), [
    { report: 'sdk', types: './a.d.ts' },
    { report: 'sdk-testing-contract', types: './b.d.ts' },
  ]);
});

test('only removed lines count, additions do not', () => {
  const add = '--- a/x.api.md\n+++ b/x.api.md\n@@ -3,0 +4 @@\n+export function f(): void;\n';
  assert.deepEqual(removedApiLines(add), []);
  const change = add + '-export function g(): void;\n';
  assert.deepEqual(removedApiLines(change), ['-export function g(): void;']);
});

test('parseApiChange reads one line of the PR body', () => {
  assert.equal(parseApiChange('## What\nx\n\nAPI-Change: #42\n'), 42);
  assert.equal(parseApiChange('see API-Change: #42 here'), null);
  assert.equal(parseApiChange(undefined), null);
});

test('the issue must exist, be a Design issue and be closed', () => {
  assert.deepEqual(checkApiChangeIssue(7, { type: { name: 'Design' }, state: 'closed' }), []);
  assert.deepEqual(checkApiChangeIssue(7, null), ['API-Change: #7 does not exist']);
  assert.deepEqual(checkApiChangeIssue(7, { type: { name: 'Task' }, state: 'open' }), [
    '#7 is not a Design issue',
    '#7 is not closed',
  ]);
});
