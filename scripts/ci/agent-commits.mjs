// Gates `role-paths` and `tests-untouched` (docs/dev/design/basics/07-CI.md §2).
//
//   node scripts/ci/agent-commits.mjs role-paths|tests-untouched <base-sha> <head-sha>
//
// Both read the `Agent-Role: <role>` trailer of every commit in base..head. A commit made by
// one of the Apps (`kapsle-agent`, `kapsle-controller`) must carry it. A commit by a human
// without the trailer is not an agent commit and is not checked.

import { execFileSync } from 'node:child_process';

const APP_AUTHOR = /kapsle-(agent|controller)/i;

/** Unit tests and type tests (03-Testing.md §1.1.8). */
const isTest = (f) => /\.test(-d)?\.ts$/.test(f);
/** A helper shared by test files: `packages/<pkg>/src/testing/…-fixtures.ts`. Not the fakes next to it. */
const isFixtureHelper = (f) => /^packages\/[^/]+\/src\/testing\/[^/]+-fixtures\.ts$/.test(f);
/** A contract suite is a test (03-Testing.md §1.1.6); `index.ts` only exports it. */
const isContractSuite = (f) =>
  /^packages\/[^/]+\/src\/testing\/contract\/(?!index\.ts$)[^/]+\.ts$/.test(f);
/** `tests/` at the root or in a package: E2E tests, harness and fixture files. */
const isTestsDir = (f) => /^(packages\/[^/]+\/)?tests\//.test(f);
const isFixture = (f) => f.startsWith('fixtures/') || isFixtureHelper(f);
const isMeasured = (f) => /^(fixtures|(packages\/[^/]+\/)?tests\/fixtures)\/captured\//.test(f);

/** Paths a role may touch. A role that is not listed may not commit at all. */
const ROLE_RULES = {
  Coder: { may: (f) => !f.startsWith('docs/'), rule: 'the Coder changes nothing under docs/' },
  Writer: { may: (f) => f.startsWith('docs/user/'), rule: 'the Writer changes only docs/user/' },
  Decider: {
    may: (f) => f.startsWith('docs/dev/design/') && !f.startsWith('docs/dev/design/basics/'),
    rule: 'the Decider changes only docs/dev/design/, not basics/',
  },
  Tester: {
    may: (f) =>
      !isMeasured(f) && (isTest(f) || isContractSuite(f) || isTestsDir(f) || isFixture(f)),
    rule: 'the Tester changes only tests and hand-written fixtures',
  },
};

/** @typedef {{sha: string, author: string, role: string|null, files: string[]}} Commit */

/** @param {Commit[]} commits @returns {string[]} problems */
export function checkRolePaths(commits) {
  const problems = [];
  for (const c of commits) {
    const isApp = APP_AUTHOR.test(c.author);
    const at = c.sha.slice(0, 8);
    if (c.role === null) {
      if (isApp) problems.push(`${at}: a commit of ${c.author} has no Agent-Role trailer`);
      continue;
    }
    const rules = ROLE_RULES[c.role];
    if (!rules) {
      problems.push(`${at}: role "${c.role}" may not commit (Agent-Role trailer)`);
      continue;
    }
    for (const f of c.files.filter((f) => !rules.may(f))) {
      problems.push(`${at}: ${rules.rule}, but the commit changes ${f}`);
    }
  }
  return problems;
}

/** After the first Tester commit, Coder and Writer leave tests and fixtures alone. */
export function checkTestsUntouched(commits) {
  const problems = [];
  let testerSeen = false;
  for (const c of commits) {
    if (c.role === 'Tester') testerSeen = true;
    else if (testerSeen && (c.role === 'Coder' || c.role === 'Writer')) {
      for (const f of c.files.filter(
        (f) => isTest(f) || isContractSuite(f) || isTestsDir(f) || isFixture(f),
      )) {
        problems.push(`${c.sha.slice(0, 8)}: ${c.role} changes ${f} after the Tester's commit`);
      }
    }
  }
  return problems;
}

/** @returns {Commit[]} oldest first */
export function readCommits(base, head) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  const log = git(
    'log',
    '--reverse',
    '--no-merges',
    '--format=%H%x1f%an <%ae>%x1f%(trailers:key=Agent-Role,valueonly,separator=%x2c)%x1e',
    `${base}..${head}`,
  );
  return log
    .split('\x1e')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((record) => {
      const [sha, author, role] = record.split('\x1f');
      const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', '--root', sha)
        .split('\n')
        .filter(Boolean);
      return { sha, author, role: role.trim() === '' ? null : role.trim(), files };
    });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [gate, base, head] = process.argv.slice(2);
  const check = { 'role-paths': checkRolePaths, 'tests-untouched': checkTestsUntouched }[gate];
  if (!check || !base || !head) {
    console.error('usage: agent-commits.mjs role-paths|tests-untouched <base> <head>');
    process.exit(2);
  }
  const problems = check(readCommits(base, head));
  for (const p of problems) console.error(`::error title=${gate}::${p}`);
  process.exit(problems.length === 0 ? 0 : 1);
}
