import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPrBody } from './pr-body.mjs';

const full = `## What
Adds the framer. Closes #42

## How verified
unit: framer.test.ts

## Coverage matrix
| row | test |

## Dependencies
none

## Checklist
- [x] done
`;

test('a complete body passes', () => {
  assert.deepEqual(
    checkPrBody(full, ['packages/modbus-kit/src/a.ts', 'packages/modbus-kit/package.json']),
    [],
  );
});

test('What must end with Closes or Refs', () => {
  const body = full.replace('Closes #42', 'and more');
  assert.match(checkPrBody(body, [])[0], /must end with/);
});

test('matrix and dependencies are required only when relevant', () => {
  const body = '## What\nx. Refs #1\n## How verified\ny\n## Checklist\n- [x] z';
  assert.deepEqual(checkPrBody(body, ['docs/a.md']), []);
  assert.deepEqual(checkPrBody(body, ['packages/ui/src/a.ts']), [
    'missing section "## Coverage matrix"',
  ]);
  assert.deepEqual(checkPrBody(body, ['package.json']), ['missing section "## Dependencies"']);
});

test('an empty section fails', () => {
  assert.deepEqual(checkPrBody(full.replace('unit: framer.test.ts', ''), []), [
    'section "## How verified" is empty',
  ]);
});
