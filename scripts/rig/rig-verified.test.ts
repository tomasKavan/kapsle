// The label `needs-rig` after a green full run: test-rig/03 §5. GitHub is the fake repository.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { FakeReportGitHub, type FakeIssue } from './fake-report-github.ts';
import { markVerified, NEEDS_RIG } from './rig-verified.ts';

const OLDER = 'a'.repeat(40);
const TESTED = '0123456789abcdef0123456789abcdef01234567';
const NEWER = 'b'.repeat(40);

function newGitHub(): FakeReportGitHub {
  const github = new FakeReportGitHub();
  github.addCommits(OLDER, TESTED, NEWER);
  return github;
}

/** A closed Task with `needs-rig`, and one merged pull request for each commit. */
function addTask(
  github: FakeReportGitHub,
  number: number,
  mergeCommits: readonly string[],
): FakeIssue {
  const task = github.addIssue(number, { open: false, labels: [NEEDS_RIG, 'area/ci'] });
  mergeCommits.forEach((mergeCommit, i) => {
    const body = `## What\nA change.\n\nCloses #${String(number)}\n`;
    github.addMergedPull({ number: number + 1000 + i, body, mergeCommit });
  });
  return task;
}

function assertVerified(task: FakeIssue): void {
  assert.deepEqual(task.comments, [`Verified on the rig, ${TESTED}`]);
  assert.deepEqual([...task.labels], ['area/ci']);
}

function assertKept(github: FakeReportGitHub, issue: FakeIssue): void {
  assert.ok(issue.labels.has(NEEDS_RIG), `#${String(issue.number)} lost its label`);
  assert.deepEqual(issue.comments, []);
  assert.deepEqual(github.writes, []);
}

describe('a Task the tested commit contains', () => {
  for (const [what, mergeCommit] of [
    ['is the tested commit', TESTED],
    ['is older than the tested commit', OLDER],
  ] as const) {
    test(`[test-rig/03 §5] its merge commit ${what}: the label is removed, with the comment`, async () => {
      const github = newGitHub();
      const task = addTask(github, 312, [mergeCommit]);

      assert.deepEqual(await markVerified(TESTED, github), []);

      assertVerified(task);
    });
  }

  test('[test-rig/03 §5] two merged pull requests, both in the commit: the label is removed once', async () => {
    const github = newGitHub();
    const task = addTask(github, 312, [OLDER, TESTED]);

    assert.deepEqual(await markVerified(TESTED, github), []);

    assertVerified(task);
  });
});

describe('an issue that keeps its label', () => {
  test('[test-rig/03 §5] a Task merged after the tested commit', async () => {
    const github = newGitHub();
    const task = addTask(github, 312, [NEWER]);

    assert.deepEqual(await markVerified(TESTED, github), []);

    assertKept(github, task);
  });

  test('[test-rig/03 §5] a Task with two merged pull requests, one of them after the tested commit', async () => {
    const github = newGitHub();
    const task = addTask(github, 312, [OLDER, NEWER]);

    assert.deepEqual(await markVerified(TESTED, github), []);

    assertKept(github, task);
  });

  test('[test-rig/03 §5] an open Task', async () => {
    const github = newGitHub();
    const task = addTask(github, 312, [OLDER]);
    task.open = true;

    assert.deepEqual(await markVerified(TESTED, github), []);

    assertKept(github, task);
  });

  test('[test-rig/03 §5] a closed Task without a merged pull request; one of #3120 is not its own', async () => {
    const github = newGitHub();
    const task = github.addIssue(312, { open: false, labels: [NEEDS_RIG] });
    github.addMergedPull({ number: 400, body: 'Closes #3120', mergeCommit: OLDER });
    github.addMergedPull({ number: 401, body: 'See #312.', mergeCommit: OLDER });

    assert.deepEqual(await markVerified(TESTED, github), []);

    assertKept(github, task);
  });

  test('[test-rig/03 §5] an issue that is no Task', async () => {
    const github = newGitHub();
    const bug = addTask(github, 312, [OLDER]);
    bug.type = 'Bug';

    assert.deepEqual(await markVerified(TESTED, github), []);

    assertKept(github, bug);
  });
});

describe('a call that fails', () => {
  test('[test-rig/03 §5] a failed comment leaves the label for the next run, and the other Task is done', async () => {
    const github = newGitHub();
    const first = addTask(github, 312, [OLDER]);
    const second = addTask(github, 318, [OLDER]);
    github.fail((call) => call.op === 'comment' && call.issue === 312);

    const problems = await markVerified(TESTED, github);

    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0] ?? '', /312/);
    assert.ok(first.labels.has(NEEDS_RIG));
    assertVerified(second);
  });
});
