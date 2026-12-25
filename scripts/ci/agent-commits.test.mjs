import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkRolePaths, checkTestsUntouched } from './agent-commits.mjs';

const bot = 'kapsle-agent[bot] <1+kapsle-agent[bot]@users.noreply.github.com>';
const human = 'Tomas <t@example.com>';
const c = (sha, role, files, author = bot) => ({ sha: sha.padEnd(40, '0'), author, role, files });

test('role-paths: each role in its own paths passes', () => {
  assert.deepEqual(
    checkRolePaths([
      c('a', 'Coder', ['packages/ui/src/a.ts', 'packages/ui/src/a.test.ts']),
      c('b', 'Writer', ['docs/user/x.md']),
      c('c', 'Tester', ['tests/e2e/sim/a.test.ts', 'fixtures/handwritten/x.json']),
    ]),
    [],
  );
});

test('role-paths: the Coder may not touch docs, the Writer only docs/user', () => {
  const p = checkRolePaths([
    c('a', 'Coder', ['docs/dev/x.md']),
    c('b', 'Writer', ['docs/dev/y.md', 'packages/ui/src/a.ts']),
  ]);
  assert.equal(p.length, 3);
});

test('role-paths: the Decider changes only the design docs, not basics/', () => {
  assert.deepEqual(checkRolePaths([c('a', 'Decider', ['docs/dev/design/kapsle/05-X.md'])]), []);
  const p = checkRolePaths([
    c('b', 'Decider', ['docs/dev/design/basics/06-Pipeline.md', 'docs/user/x.md', 'AGENTS.md']),
  ]);
  assert.equal(p.length, 3);
});

test('role-paths: the Tester may not touch source or measured fixtures', () => {
  const p = checkRolePaths([
    c('a', 'Tester', ['packages/ui/src/a.ts', 'fixtures/captured/t.json']),
  ]);
  assert.equal(p.length, 2);
});

test('a fixture helper belongs to the Tester, the fakes next to it do not', () => {
  const helper = 'packages/ui/src/testing/a-fixtures.ts';
  const tester = c('a', 'Tester', [helper]);
  assert.deepEqual(checkRolePaths([tester]), []);
  assert.equal(checkRolePaths([c('b', 'Tester', ['packages/ui/src/testing/fake-a.ts'])]).length, 1);
  assert.equal(checkTestsUntouched([tester, c('c', 'Coder', [helper])]).length, 1);
});

test('role-paths: the Planner and the Controller do not commit; unknown roles fail', () => {
  assert.equal(checkRolePaths([c('a', 'Controller', ['x'])]).length, 1);
  assert.equal(checkRolePaths([c('a', 'Planner', ['x'])]).length, 1);
  assert.equal(checkRolePaths([c('a', 'Wizard', ['x'])]).length, 1);
});

test('role-paths: an App commit needs the trailer, a human commit does not', () => {
  assert.equal(checkRolePaths([c('a', null, ['x'])]).length, 1);
  assert.deepEqual(checkRolePaths([c('a', null, ['docs/x.md'], human)]), []);
});

test('tests-untouched: Coder and Writer change tests only before the first Tester commit', () => {
  const before = checkTestsUntouched([
    c('a', 'Coder', ['packages/ui/src/a.test.ts']),
    c('b', 'Tester', ['packages/ui/src/a.test.ts']),
    c('c', 'Coder', ['packages/ui/src/a.ts']),
  ]);
  assert.deepEqual(before, []);
  const after = checkTestsUntouched([
    c('b', 'Tester', ['packages/ui/src/a.test.ts']),
    c('c', 'Coder', ['packages/ui/src/a.test.ts', 'fixtures/x.json']),
    c('d', 'Writer', ['fixtures/y.json']),
    c('e', 'Tester', ['packages/ui/src/a.test.ts']),
  ]);
  assert.equal(after.length, 3);
});

test('a type test is a test: the Tester writes it, the Coder then leaves it alone', () => {
  const tester = c('a', 'Tester', ['packages/ui/src/a.test-d.ts']);
  assert.deepEqual(checkRolePaths([tester]), []);
  const coder = c('b', 'Coder', ['packages/ui/src/a.test-d.ts']);
  assert.equal(checkTestsUntouched([tester, coder]).length, 1);
});

test("a package's tests/ folder belongs to the Tester, its captured fixtures to nobody", () => {
  const fixture = 'packages/main/tests/fixtures/config/valid.yaml';
  const tester = c('a', 'Tester', [fixture]);
  assert.deepEqual(checkRolePaths([tester]), []);
  assert.equal(checkTestsUntouched([tester, c('b', 'Coder', [fixture])]).length, 1);
  const measured = 'packages/main/tests/fixtures/captured/a.json';
  assert.equal(checkRolePaths([c('c', 'Tester', [measured])]).length, 1);
});

test('a contract suite belongs to the Tester, its index.ts to the Coder', () => {
  const suite = 'packages/ui/src/testing/contract/a-contract.ts';
  const tester = c('a', 'Tester', [suite]);
  assert.deepEqual(checkRolePaths([tester]), []);
  assert.equal(checkTestsUntouched([tester, c('b', 'Coder', [suite])]).length, 1);
  const index = 'packages/ui/src/testing/contract/index.ts';
  assert.equal(checkRolePaths([c('c', 'Tester', [index])]).length, 1);
  assert.deepEqual(checkTestsUntouched([tester, c('d', 'Coder', [index])]), []);
});
