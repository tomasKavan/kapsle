import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildModel, needsBlockers, needsComments, readComments } from './model.mjs';

const raw = (number, type, o = {}) => ({
  number,
  type: { name: type },
  title: `issue ${number}`,
  html_url: `https://github.com/o/r/issues/${number}`,
  state: 'open',
  labels: [],
  comments: 0,
  ...(o.parent ? { parent_issue_url: `https://api.github.com/repos/o/r/issues/${o.parent}` } : {}),
  ...o,
});
const comment = (login, body) => ({ user: { login }, body, html_url: 'https://github.com/o/r' });
const data = (o) => ({
  raws: [],
  blockedBy: new Map(),
  comments: new Map(),
  pulls: [],
  runs: [],
  prRuns: [],
  ...o,
});
const STATUS = '<!-- pm-status -->\nStage: freeze since 2026-01-01T10:00:00Z';

test('comments of a stranger are ignored', () => {
  const notes = readComments([comment('stranger', '**Needs human**\n**Stuck on:** x')]);
  assert.equal(notes.stuckOn, null);
});

test('a stuck Task is waiting, with its reason, stage and PR', () => {
  const m = buildModel(
    data({
      raws: [
        raw(2, 'Task', {
          labels: [{ name: 'needs-human' }, { name: 'for-maintainer' }],
          comments: 2,
        }),
      ],
      comments: new Map([
        [
          2,
          [
            comment('kapsle-agent[bot]', STATUS),
            comment('kapsle-agent[bot]', '**Needs human** — step #2\r\n**Stuck on:** red CI\r\n'),
          ],
        ],
      ]),
      pulls: [{ number: 9, body: 'Closes #2', head: { sha: 'abc' }, html_url: 'u', draft: true }],
      prRuns: [
        { head_sha: 'abc', status: 'completed', conclusion: 'success', run_started_at: '1' },
      ],
    }),
  );
  assert.equal(m.waiting[0].kind, 'for-maintainer');
  assert.equal(m.waiting[0].issue.notes.stuckOn, 'red CI');
  assert.equal(m.tasks[0].column, 'freeze');
  assert.equal(m.tasks[0].pr.ci, 'success');
});

test('an open Design that blocks work is waiting; the blocked Task is queued', () => {
  const m = buildModel(
    data({
      raws: [raw(1, 'Design'), raw(2, 'Task')],
      blockedBy: new Map([[2, [1]]]),
    }),
  );
  assert.equal(m.waiting[0].kind, 'design');
  assert.equal(m.tasks[0].column, 'queue');
  assert.deepEqual(m.tasks[0].blockers, [1]);
});

test('a Feature counts its leaf Tasks, through a split Task', () => {
  const m = buildModel(
    data({
      raws: [
        raw(1, 'Phase'),
        raw(2, 'Feature', { parent: 1 }),
        raw(3, 'Task', { parent: 2 }),
        raw(4, 'Task', { parent: 3, state: 'closed' }),
        raw(5, 'Task', { parent: 3 }),
        raw(6, 'Task', { parent: 2, state: 'closed', state_reason: 'not_planned' }),
      ],
    }),
  );
  const [feature] = m.phases[0].features;
  assert.deepEqual([feature.done, feature.total], [1, 2]);
});

test('agent runs: skipped are dropped, role comes from the run name or the workflow', () => {
  const run = (name, display_title, o = {}) => ({
    name,
    display_title,
    status: 'completed',
    conclusion: 'success',
    run_started_at: o.at,
    updated_at: o.at,
    html_url: 'u',
    ...o,
  });
  const m = buildModel(
    data({
      raws: [raw(2, 'Task')],
      runs: [
        run('agent-stage', 'build #2 issue 2', { at: '3' }),
        run('agent-stage', 'issue 2', { at: '2' }),
        run('agent-plan', 'issue 2', { at: '1' }),
        run('agent-review', 'issue 2', { at: '0', conclusion: 'skipped' }),
      ],
    }),
  );
  assert.deepEqual(
    m.runs.map((r) => [r.role, r.issue]),
    [
      ['Coder', 2],
      [null, 2],
      ['Planner', 2],
    ],
  );
});

test('requests are spent only where they tell something', () => {
  assert.equal(needsComments(raw(1, 'Task', { comments: 1 })), true);
  assert.equal(needsComments(raw(1, 'Feature', { comments: 1 })), false);
  assert.equal(
    needsBlockers(raw(1, 'Task', { issue_dependencies_summary: { blocked_by: 0 } })),
    false,
  );
});

test('what the Decider takes does not wait for the maintainer', () => {
  const released = {
    issue_field_values: [
      {
        issue_field_name: 'Dev process',
        single_select_option: { name: 'Released for agents' },
      },
    ],
  };
  const m = buildModel(
    data({
      raws: [
        raw(1, 'Design', released),
        raw(2, 'Task', { labels: [{ name: 'needs-human' }] }),
        raw(3, 'Task', { labels: [{ name: 'needs-spec' }] }),
        raw(4, 'Feature', { labels: [{ name: 'needs-human' }] }),
      ],
      blockedBy: new Map([[3, [1]]]),
    }),
  );
  assert.deepEqual(
    m.waiting.map((w) => [w.kind, w.issue.number]),
    [['needs-human', 4]],
  );
});

test('an agent-decide run is the Decider', () => {
  const run = {
    name: 'agent-decide',
    display_title: 'decide #2 issue 2',
    status: 'completed',
    conclusion: 'success',
    run_started_at: '1',
    updated_at: '1',
  };
  const [r] = buildModel(data({ raws: [raw(2, 'Task')], runs: [run] })).runs;
  assert.deepEqual([r.role, r.issue, r.stage], ['Decider', 2, null]);
});
