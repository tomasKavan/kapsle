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
  decidable,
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

const toPlan = { labels: ['needs-planning'] };
const planned = (issues) => plan(issues).filter((a) => a.type === 'startPlanner');

test('a Feature labelled needs-planning starts the Planner once its Designs are closed', () => {
  const feature = (o) => [
    issue(1, 'Feature', { ...toPlan, ...o }),
    issue(2, 'Design', { parent: 1, ...done }),
  ];
  assert.deepEqual(plan(feature({})), [{ type: 'startPlanner', issue: 1 }]);
  assert.deepEqual(plan(feature({ labels: [] })), [], 'no label, no Planner');
  assert.deepEqual(plan(feature({ labels: ['needs-planning', 'planning'] })), []);
  assert.deepEqual(plan(feature({ labels: ['needs-planning', 'needs-human'] })), []);
  assert.deepEqual(plan(feature({ devProcess: null })), []);
  assert.deepEqual(plan([issue(1, 'Feature', toPlan)]), [], 'no Design issue yet');
  const open = [issue(1, 'Feature', toPlan), issue(2, 'Design', { parent: 1, devProcess: null })];
  assert.deepEqual(plan(open), [], 'a Design issue is open');
});

test('a Feature with a closed Task and needs-planning is planned, not closed (#157)', () => {
  const issues = (o) => [
    issue(1, 'Feature', o),
    issue(2, 'Design', { parent: 1, ...done }),
    issue(3, 'Task', { parent: 1, devProcess: null, ...done }),
  ];
  assert.deepEqual(plan(issues(toPlan)), [{ type: 'startPlanner', issue: 1 }]);
  assert.deepEqual(plan(issues({})), [{ type: 'closeCompleted', issue: 1 }]);
});

test('a Task labelled needs-planning starts the Planner and is not ready', () => {
  const t = (labels) => [issue(1, 'Feature'), issue(2, 'Task', { parent: 1, labels })];
  assert.deepEqual(plan(t(['needs-planning'])), [{ type: 'startPlanner', issue: 2 }]);
  assert.deepEqual(plan(t(['needs-planning', 'planning'])), []);
});

test('no Task starts while its Feature is planned; a running stage goes on', () => {
  const issues = (stage) => [
    issue(1, 'Feature', toPlan),
    issue(2, 'Design', { parent: 1, ...done }),
    issue(3, 'Task', { parent: 1 }),
    issue(4, 'Task', { parent: 3, stage }),
  ];
  assert.equal(ready(issues(null)[3], index(issues(null))), false);
  assert.deepEqual(plan(issues(null)), [{ type: 'startPlanner', issue: 1 }]);
  assert.deepEqual(plan(issues('build')).at(-1), { type: 'trackStage', issue: 4, stage: 'build' });
});

test('the Planner waits for an open blocking Feature; a Bug needs no Design', () => {
  const issues = [
    issue(1, 'Feature', toPlan),
    issue(2, 'Design', { parent: 1, ...done }),
    issue(3, 'Feature', { ...toPlan, blockedBy: [1] }),
    issue(4, 'Design', { parent: 3, ...done }),
    issue(5, 'Bug', toPlan),
  ];
  assert.deepEqual(
    planned(issues).map((a) => a.issue),
    [1, 5],
  );
});

test('needs-spec ends when the blocking Design issue is closed', () => {
  const t = (design) => [
    issue(1, 'Feature'),
    issue(2, 'Design', { parent: 1, devProcess: null, ...design }),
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
    issue(4, 'Task', { parent: 1, blockedBy: [2], labels: ['needs-human', 'for-maintainer'] }),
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
    endedEarly: 'build',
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
      'Ended early: build',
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
    { type: 'startDecider', issue: 2 },
  ]);
  const waiting = { ...old, labels: ['needs-human', 'for-maintainer'] };
  assert.deepEqual(plan(working(waiting), NOW), [{ type: 'stopClock', issue: 2 }]);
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

// The Decider (06-Pipeline §8)

const decides = (issues, now = NOW) =>
  plan(issues, now).filter((a) => ['startDecider', 'trackDeciding', 'handOver'].includes(a.type));
const start = (number) => ({ type: 'startDecider', issue: number });
const feature = issue(1, 'Feature');
const design = (number, o = {}) => issue(number, 'Design', { parent: 1, ...o });
const human = (number, o = {}) =>
  issue(number, 'Task', { parent: 1, stage: 'build', labels: ['needs-human'], ...o });
const pr = (o = {}) => ({
  number: 30,
  nodeId: 'n30',
  sha: 's30',
  approved: false,
  behind: false,
  rejected: false,
  rejections: 0,
  ciFailed: false,
  ...o,
});

test('[06 §8.1] decidable: a released Design, and a released Task with needs-human', () => {
  const of = (i, others = []) => decidable(i, index([feature, i, ...others]).byNumber);
  assert.equal(of(design(2)), true);
  assert.equal(of(human(2)), true);
  assert.equal(of(design(2, { devProcess: null })), false, 'a Manual Design');
  assert.equal(of(design(2, { labels: ['for-maintainer'] })), false);
  assert.equal(of(design(2, { labels: ['deciding'] })), false);
  assert.equal(of(design(2, { blockedBy: [3] }), [design(3)]), false, 'a blocked Design');
  assert.equal(of(design(2, done)), false);
  assert.equal(of(issue(2, 'Task', { parent: 1 })), false, 'a Task with nothing to answer');
  assert.equal(of(human(2, { labels: ['needs-human', 'for-maintainer'] })), false);
  assert.equal(of(human(2, { labels: ['needs-human', 'planning'] })), false);
  const bug = issue(2, 'Feature', { labels: ['needs-human'] });
  assert.equal(of(bug), false, 'needs-human on a Feature waits for the maintainer');
});

test('[06 §8.1] one issue at a time: the one that blocks the most, then the lowest number', () => {
  const issues = [
    feature,
    design(2),
    design(3),
    issue(4, 'Task', { parent: 1, blockedBy: [3], devProcess: null }),
  ];
  assert.deepEqual(decides(issues), [start(3)]);
  assert.deepEqual(decides([feature, design(3), design(2)]), [start(2)]);
  const busy = human(5, { labels: ['needs-human', 'deciding'], decidingSince: NOW.toISOString() });
  assert.deepEqual(decides([...issues, busy]), []);
});

test('[06 §8.1] a deciding label gets a clock and goes to the maintainer after 4 hours', () => {
  const t = (decidingSince) => [
    feature,
    human(2, { labels: ['needs-human', 'deciding'], decidingSince }),
  ];
  assert.deepEqual(decides(t(null)), [{ type: 'trackDeciding', issue: 2 }]);
  assert.deepEqual(decides(t('2026-12-21T17:00:00Z')), []);
  assert.deepEqual(decides(t('2026-12-21T15:00:00Z')), [
    { type: 'handOver', issue: 2, reason: 'the Decider has made no progress for 5 hours' },
  ]);
});

test('[06 §8.4] a Design with a PR waits for its review until it is rejected', () => {
  assert.deepEqual(decides([feature, design(2, { pr: pr() })]), []);
  assert.deepEqual(decides([feature, design(2, { pr: pr({ rejected: true }) })]), [start(2)]);
});

test('[06 §8.4] no second design while a design PR is open; a Task still gets its answer', () => {
  const open = design(2, { pr: pr() });
  assert.deepEqual(decides([feature, open, design(3)]), []);
  assert.deepEqual(decides([feature, open, design(3), human(4)]), [start(4)]);
});

test('[06 §8.4] two rejections, or red CI on an approved PR, go to the maintainer', () => {
  const twice = design(2, { pr: pr({ rejected: true, rejections: 2 }) });
  assert.deepEqual(decides([feature, twice]), [
    { type: 'handOver', issue: 2, reason: '2 rejections of the design PR' },
  ]);
  const red = design(2, { pr: pr({ approved: true, ciFailed: true }) });
  assert.deepEqual(decides([feature, red]), [
    { type: 'handOver', issue: 2, reason: 'the approved design PR #30 has red CI' },
  ]);
  const gone = design(2, { pr: pr({ rejections: 2 }), labels: ['for-maintainer'] });
  assert.deepEqual(decides([feature, gone]), []);
});

test('[06 §8.4] an approved design PR behind main is rebased, in turn with the Task PRs', () => {
  const behind = design(2, { pr: pr({ approved: true, behind: true }) });
  assert.deepEqual(rebases(feature, behind), [
    { type: 'rebase', issue: 2, pr: 30, nodeId: 'n30', sha: 's30', design: true },
  ]);
  assert.equal(rebases(reviewing(9, 10), behind)[0].issue, 9);
  const reviewed = design(2, { labels: ['deciding'], pr: pr({ approved: true }) });
  assert.deepEqual(rebases(reviewed, reviewing(9, 40)), [], 'wait for the one under review');
});

test('[06 §4] restart takes for-maintainer off with needs-human', () => {
  const off = { type: 'removeLabel', issue: 2, label: 'for-maintainer' };
  assert.deepEqual(restart(issue(2, 'Task', { labels: ['for-maintainer'] })), [off]);
  const stopped = issue(2, 'Task', { stage: 'build', labels: ['for-maintainer'] });
  assert.deepEqual(restart(stopped)[0], off);
  assert.equal(restart(stopped).length, 4);
});

test('[06 §8] the clock and the answer of the Decider round-trip in the status comment', () => {
  const s = { ...emptyStatus(), decidingSince: '2026-12-21T20:00:00Z', decided: 1 };
  assert.match(renderStatus(s), /Deciding since: 2026-12-21T20:00:00Z\nDecided: 1 of 1$/);
  assert.deepEqual(parseStatus(renderStatus(s)), s);
});
