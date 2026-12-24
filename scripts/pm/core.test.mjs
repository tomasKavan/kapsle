import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  effectiveBlockers,
  emptyStatus,
  index,
  limitReached,
  parseStatus,
  plan,
  ready,
  released,
  renderStatus,
  restart,
  ROLE_OF,
  STAGES,
  whyNotStage,
} from './core.mjs';

const R = 'Released for agents';
const issue = (number, type, o = {}) => ({
  number,
  type,
  state: 'open',
  stateReason: null,
  parent: null,
  blockedBy: [],
  labels: [],
  devProcess: R,
  stage: null,
  ...o,
});
const done = { state: 'closed', stateReason: 'completed' };

test('released: every issue up to the Feature must be released; empty means Manual', () => {
  const ix = index([
    issue(1, 'Feature'),
    issue(2, 'Task', { parent: 1 }),
    issue(3, 'Task', { parent: 2, devProcess: null }),
    issue(4, 'Task', { parent: 2 }),
    issue(5, 'Feature', { devProcess: 'Manual' }),
    issue(6, 'Task', { parent: 5 }),
    issue(7, 'Task'),
  ]);
  assert.equal(released(ix.byNumber.get(4), ix.byNumber), true);
  assert.equal(released(ix.byNumber.get(3), ix.byNumber), false);
  assert.equal(released(ix.byNumber.get(6), ix.byNumber), false);
  assert.equal(released(ix.byNumber.get(7), ix.byNumber), false, 'a Task with no Feature above');
});

test('effectiveBlockers inherits from the parents', () => {
  const ix = index([
    issue(1, 'Feature', { blockedBy: [90] }),
    issue(2, 'Task', { parent: 1, blockedBy: [91] }),
    issue(3, 'Task', { parent: 2, blockedBy: [92] }),
  ]);
  assert.deepEqual(effectiveBlockers(ix.byNumber.get(3), ix.byNumber).sort(), [90, 91, 92]);
});

test('ready: a free leaf Task of a released Feature starts at scout', () => {
  const issues = [issue(1, 'Feature'), issue(2, 'Task', { parent: 1 })];
  assert.deepEqual(plan(issues), [{ type: 'setStage', issue: 2, stage: 'scout' }]);
});

test('ready: not when started, labelled, blocked, a parent, or not released', () => {
  const base = [issue(1, 'Feature'), issue(9, 'Task', { parent: 1, ...done })];
  const cases = {
    started: { stage: 'build' },
    'needs-human': { labels: ['needs-human'] },
    'needs-spec': { labels: ['needs-spec'] },
    'open blocker': { blockedBy: [8] },
    manual: { devProcess: null },
  };
  for (const [name, o] of Object.entries(cases)) {
    const issues = [
      ...base,
      issue(8, 'Task', { parent: 1 }),
      issue(2, 'Task', { parent: 1, ...o }),
    ];
    assert.equal(
      ready(
        issues.find((i) => i.number === 2),
        index(issues),
      ),
      false,
      name,
    );
  }
  const parent = [
    issue(1, 'Feature'),
    issue(2, 'Task', { parent: 1 }),
    issue(3, 'Task', { parent: 2 }),
  ];
  assert.equal(ready(parent[1], index(parent)), false, 'a Task with child Tasks');
  assert.equal(ready(parent[2], index(parent)), true);
});

test('ready: a blocker closed as not planned still blocks', () => {
  const issues = [
    issue(1, 'Feature'),
    issue(8, 'Task', { parent: 1, state: 'closed', stateReason: 'not_planned' }),
    issue(2, 'Task', { parent: 1, blockedBy: [8] }),
  ];
  assert.equal(ready(issues[2], index(issues)), false);
});

test('a Feature with closed Designs and no Tasks starts the Planner, once', () => {
  const feature = (o) => [issue(1, 'Feature', o), issue(2, 'Design', { parent: 1, ...done })];
  assert.deepEqual(plan(feature({})), [{ type: 'startPlanner', issue: 1 }]);
  assert.deepEqual(plan(feature({ labels: ['planning'] })), []);
  assert.deepEqual(plan(feature({ devProcess: null })), []);
  assert.deepEqual(plan(feature({ labels: ['needs-human'] })), []);
  assert.deepEqual(plan([issue(1, 'Feature')]), [], 'no Design issue yet');
  const open = [issue(1, 'Feature'), issue(2, 'Design', { parent: 1 })];
  assert.deepEqual(plan(open), [], 'a Design issue is open');
  const planned = [...feature({}), issue(3, 'Task', { parent: 1 })];
  assert.deepEqual(
    plan(planned).filter((a) => a.type === 'startPlanner'),
    [],
  );
});

test('a Task labelled needs-split starts the Planner and is not ready', () => {
  const t = (labels) => [issue(1, 'Feature'), issue(2, 'Task', { parent: 1, labels })];
  assert.deepEqual(plan(t(['needs-split'])), [{ type: 'startPlanner', issue: 2 }]);
  assert.deepEqual(plan(t(['needs-split', 'planning'])), []);
});

test('a Feature blocked by an open Feature waits; a Bug needs no Design', () => {
  const issues = [
    issue(1, 'Feature'),
    issue(2, 'Design', { parent: 1, ...done }),
    issue(3, 'Feature', { blockedBy: [1] }),
    issue(4, 'Design', { parent: 3, ...done }),
    issue(5, 'Bug'),
  ];
  assert.deepEqual(
    plan(issues)
      .filter((a) => a.type === 'startPlanner')
      .map((a) => a.issue),
    [1, 5],
  );
});

test('needs-spec ends when the blocking Design issue is closed', () => {
  const t = (design) => [
    issue(1, 'Feature'),
    issue(2, 'Design', { parent: 1, ...design }),
    issue(3, 'Task', { parent: 1, labels: ['needs-spec'], blockedBy: [2] }),
  ];
  assert.deepEqual(plan(t({})), []);
  assert.deepEqual(plan(t(done)), [{ type: 'removeLabel', issue: 3, label: 'needs-spec' }]);
});

test('containers close when all children are closed; a Phase never closes itself', () => {
  const issues = [
    issue(1, 'Phase', { devProcess: null }),
    issue(2, 'Feature', { parent: 1 }),
    issue(3, 'Task', { parent: 2, ...done }),
    issue(4, 'Task', { parent: 2, state: 'closed', stateReason: 'not_planned' }),
  ];
  assert.deepEqual(plan(issues), [{ type: 'closeCompleted', issue: 2 }]);
  const open = [...issues.slice(0, 3), issue(4, 'Task', { parent: 2 })];
  assert.deepEqual(
    plan(open).filter((a) => a.type === 'closeCompleted'),
    [],
  );
});

test('the last Feature of a Phase closed lists the merged PRs, once', () => {
  const issues = (o) => [
    issue(1, 'Phase', { devProcess: null, ...o }),
    issue(2, 'Feature', { parent: 1, ...done }),
  ];
  assert.deepEqual(plan(issues({})), [{ type: 'listPhase', issue: 1 }]);
  assert.deepEqual(plan(issues({ phaseListed: true })), []);
});

test('a dropped Task puts the Tasks it blocked into needs-human', () => {
  const issues = [
    issue(1, 'Feature'),
    issue(2, 'Task', { parent: 1, state: 'closed', stateReason: 'not_planned' }),
    issue(3, 'Task', { parent: 1, blockedBy: [2] }),
    issue(4, 'Task', { parent: 1, blockedBy: [2], labels: ['needs-human'] }),
  ];
  assert.deepEqual(plan(issues), [
    { type: 'needsHuman', issue: 3, reason: 'blocked by #2, which was closed as not planned' },
  ]);
});

test('restart resets the counters and runs the same stage again', () => {
  assert.deepEqual(restart(issue(2, 'Task', { stage: 'build' })), [
    { type: 'resetCounters', issue: 2 },
    { type: 'clearStage', issue: 2 },
    { type: 'setStage', issue: 2, stage: 'build' },
  ]);
  assert.deepEqual(restart(issue(2, 'Task')), []);
});

test('limits of 06-Pipeline §4', () => {
  const ok = { rejections: 1, ciFixPushes: 1, fixesOfOneTest: 5, suiteRuns: 9 };
  assert.equal(limitReached(ok), null);
  assert.match(limitReached({ ...ok, rejections: 2 }), /rejections/);
  assert.match(limitReached({ ...ok, ciFixPushes: 2 }), /fix pushes/);
  assert.match(limitReached({ ...ok, fixesOfOneTest: 6 }), /same test/);
  assert.match(limitReached({ ...ok, suiteRuns: 10 }), /suite runs/);
});

test('the status comment round-trips', () => {
  const s = {
    stage: 'build',
    since: '2026-12-21T20:00:00Z',
    base: { rejections: 1 },
    fixes: { '[33 §7]': 2 },
    suiteRuns: 4,
  };
  const text = renderStatus(s);
  assert.equal(
    text,
    [
      '<!-- pm-status -->',
      'Stage: build since 2026-12-21T20:00:00Z',
      'Baseline: rejections 1',
      'Fixes of [33 §7]: 2 of 3',
      'Full suite runs: 4 of 10',
    ].join('\n'),
  );
  assert.deepEqual(parseStatus(text), s);
  assert.deepEqual(parseStatus(renderStatus(emptyStatus())), emptyStatus());
  assert.equal(parseStatus('hello'), null);
  // a comment written before CI fix pushes left the baseline
  const old = '<!-- pm-status -->\nBaseline: rejections 1, CI fix pushes 3';
  assert.deepEqual(parseStatus(old)?.base, { rejections: 1 });
});

test('every stage has a role', () => {
  assert.deepEqual(Object.keys(ROLE_OF), STAGES);
});

test('a stage job runs only for an open, released Task that waits for nobody', () => {
  const t = (o, f = {}) => [issue(1, 'Feature', f), issue(2, 'Task', { parent: 1, ...o })];
  assert.equal(whyNotStage(2, t({})), null);
  assert.match(whyNotStage(2, t({}, { devProcess: null })), /not released/);
  assert.match(whyNotStage(2, t({ labels: ['needs-human'] })), /needs-human/);
  assert.match(whyNotStage(2, t({ labels: ['planning'] })), /planning/);
  assert.match(whyNotStage(2, t(done)), /closed/);
  assert.match(whyNotStage(1, t({})), /not a Task/);
  assert.match(whyNotStage(9, t({})), /does not exist/);
});

const NOW = new Date('2026-12-21T20:00:00Z');
const working = (o) => [
  issue(1, 'Feature'),
  issue(2, 'Task', { parent: 1, stage: 'build', trackedStage: 'build', ...o }),
];

test('a stage gets a clock; limits and the timeout stop it', () => {
  assert.deepEqual(plan(working({ trackedStage: null }), NOW), [
    { type: 'trackStage', issue: 2, stage: 'build' },
  ]);
  assert.deepEqual(plan(working({ trackedStage: 'tests' }), NOW), [
    { type: 'trackStage', issue: 2, stage: 'build' },
  ]);
  const fresh = { stageSince: '2026-12-21T18:00:00Z' };
  assert.deepEqual(plan(working(fresh), NOW), []);
  const counters = { rejections: 2, ciFixPushes: 0, fixesOfOneTest: 0, suiteRuns: 0 };
  assert.deepEqual(plan(working({ ...fresh, counters }), NOW), [
    { type: 'needsHuman', issue: 2, reason: '2 rejections of the PR' },
  ]);
  const old = { stageSince: '2026-12-21T15:30:00Z' };
  assert.deepEqual(plan(working(old), NOW), [
    { type: 'needsHuman', issue: 2, reason: 'stage build has made no progress for 4 hours' },
  ]);
  assert.deepEqual(plan(working({ ...old, labels: ['needs-human'] }), NOW), [
    { type: 'stopClock', issue: 2 },
  ]);
});

const reviewing = (number, pr, over = {}) => ({
  number,
  type: 'Task',
  state: 'open',
  stateReason: null,
  parent: null,
  blockedBy: [],
  labels: [],
  devProcess: 'Released for agents',
  stage: 'review',
  trackedStage: 'review',
  pr: { number: pr, nodeId: `n${pr}`, sha: `s${pr}`, approved: true, behind: true },
  ...over,
});
const rebases = (...tasks) => plan(tasks).filter((a) => a.type === 'rebase');

test('approved PRs behind main are rebased one at a time, the oldest first', () => {
  assert.deepEqual(rebases(reviewing(1, 20), reviewing(2, 10)), [
    { type: 'rebase', issue: 2, pr: 10, nodeId: 'n10', sha: 's10' },
  ]);
});

test('no rebase while an approved PR is up to date', () => {
  const current = reviewing(1, 10);
  current.pr.behind = false;
  assert.deepEqual(rebases(current, reviewing(2, 20)), []);
});

test('no rebase without an approval or for a stopped step', () => {
  const waiting = reviewing(1, 10);
  waiting.pr.approved = false;
  assert.deepEqual(rebases(waiting, reviewing(2, 20, { labels: ['needs-human'] })), []);
});

test('a step that waits for the maintainer loses its clock', () => {
  const waiting = reviewing(1, 10, { labels: ['needs-human'] });
  assert.deepEqual(plan([waiting]), [{ type: 'stopClock', issue: 1 }]);
  assert.deepEqual(plan([{ ...waiting, trackedStage: null }]), []);
});
