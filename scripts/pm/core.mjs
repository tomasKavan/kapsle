// The Project manager's decisions (docs/dev/design/basics/05-Planning.md §4–§7,
// 06-Pipeline.md §4–§5). Pure: a snapshot of issues in, a list of actions out. Reading GitHub
// and doing the actions is the adapter's job, so this file can be tested without a network.

export const STAGES = ['scout', 'interface', 'tests', 'build', 'freeze', 'docs', 'review'];

/** The role that works a stage (06-Pipeline §1.1). `merge` is CI's, not a value. */
export const ROLE_OF = {
  scout: 'Tester',
  interface: 'Coder',
  tests: 'Tester',
  build: 'Coder',
  freeze: 'Coder',
  docs: 'Writer',
  review: 'Controller',
};
export const LIMITS = {
  rejections: 2,
  ciFixPushes: 2,
  fixesAfterDiagnosis: 6,
  suiteRuns: 10,
  coverageReturns: 2,
};
/** A stage that has not moved on after this long is stuck (06-Pipeline §4). */
export const STAGE_TIMEOUT_HOURS = 4;

/**
 * @typedef {object} Issue
 * @property {number} number
 * @property {'Phase'|'Feature'|'Design'|'Task'|'Bug'} type
 * @property {'open'|'closed'} state
 * @property {'completed'|'not_planned'|null} stateReason
 * @property {number|null} parent          the parent issue (sub-issue relation)
 * @property {number[]} blockedBy          issues this one is blocked by
 * @property {string[]} labels
 * @property {string|null} devProcess      'Manual' | 'Released for agents' | null (= Manual)
 * @property {string|null} stage           one of STAGES, or null (not started)
 * @property {string|null} [trackedStage]  the stage the status comment says the clock runs for
 * @property {string|null} [stageSince]    ISO time the tracked stage began
 * @property {{rejections: number, ciFixPushes: number, fixesOfOneTest: number, suiteRuns: number}} [counters]
 * @property {{number: number, nodeId: string, sha: string, approved: boolean, behind: boolean}} [pr]
 *                                       of a Task in `review`: `approved` = auto-merge is on
 * @property {boolean} [phaseListed]       the adapter found the merged-PR list in a Phase issue
 */

/** @typedef {{type: 'setStage', issue: number, stage: string}
 *   | {type: 'clearStage', issue: number}
 *   | {type: 'startPlanner', issue: number}  // the adapter adds the label `planning`, then starts it
 *   | {type: 'addLabel' | 'removeLabel', issue: number, label: string}
 *   | {type: 'closeCompleted', issue: number}
 *   | {type: 'listPhase', issue: number}
 *   | {type: 'rebase', issue: number, pr: number, nodeId: string, sha: string}
  | {type: 'stopClock', issue: number}
  | {type: 'needsHuman', issue: number, reason: string}} Action */

const hasLabel = (i, label) => i.labels.includes(label);
const isReleased = (i) => i.devProcess === 'Released for agents';
const resolved = (i) => i?.state === 'closed' && i.stateReason === 'completed';

/** @param {Issue[]} issues */
export function index(issues) {
  const byNumber = new Map(issues.map((i) => [i.number, i]));
  const children = new Map();
  for (const i of issues) {
    if (i.parent !== null) children.set(i.parent, [...(children.get(i.parent) ?? []), i]);
  }
  return { byNumber, children };
}

/** t, its parent, … up to and including the Feature or Bug above it. null if there is none. */
function chain(t, byNumber) {
  const out = [];
  for (let i = t, guard = 0; i && guard < 20; i = byNumber.get(i.parent), guard++) {
    out.push(i);
    if (i.type === 'Feature' || i.type === 'Bug') return out;
  }
  return null;
}

/** released(t): every issue on the chain t … F(t) is `Released for agents`. */
export function released(t, byNumber) {
  const c = chain(t, byNumber);
  return c !== null && c.every(isReleased);
}

/** effectiveBlockers(t) = t.blockedBy ∪ effectiveBlockers(t.parent) */
export function effectiveBlockers(t, byNumber) {
  const out = new Set();
  for (let i = t, guard = 0; i && guard < 20; i = byNumber.get(i.parent), guard++) {
    for (const n of i.blockedBy) out.add(n);
  }
  return [...out];
}

/** A blocker that is missing from the snapshot is treated as open: wait rather than guess. */
const blocked = (t, byNumber) =>
  effectiveBlockers(t, byNumber).some((n) => !resolved(byNumber.get(n)));

export function ready(t, ix) {
  return (
    t.type === 'Task' &&
    t.state === 'open' &&
    !(ix.children.get(t.number) ?? []).some((c) => c.type === 'Task') &&
    released(t, ix.byNumber) &&
    t.stage === null &&
    !hasLabel(t, 'needs-human') &&
    !hasLabel(t, 'needs-spec') &&
    !hasLabel(t, 'needs-split') &&
    !hasLabel(t, 'planning') &&
    !blocked(t, ix.byNumber)
  );
}

/** @param {Issue[]} issues @returns {Action[]} */
export function plan(issues, now = new Date()) {
  const ix = index(issues);
  const actions = [];
  for (const t of issues) {
    const kids = ix.children.get(t.number) ?? [];
    const open = t.state === 'open';

    if (ready(t, ix)) actions.push({ type: 'setStage', issue: t.number, stage: 'scout' });

    // A Feature or Bug without Tasks is planned once its Designs are closed (05-Planning §6).
    if (open && (t.type === 'Feature' || t.type === 'Bug')) {
      const designs = kids.filter((k) => k.type === 'Design');
      const plannable =
        released(t, ix.byNumber) &&
        !hasLabel(t, 'needs-human') &&
        !hasLabel(t, 'planning') &&
        !kids.some((k) => k.type === 'Task') &&
        designs.every(resolved) &&
        (t.type === 'Bug' || designs.length > 0) &&
        !blocked(t, ix.byNumber);
      if (plannable) actions.push({ type: 'startPlanner', issue: t.number });
    }

    // A Task in a stage: start its clock, and stop it at a limit or a timeout (06-Pipeline §4).
    if (open && t.type === 'Task' && t.stage !== null && !hasLabel(t, 'needs-human')) {
      if (t.trackedStage !== t.stage) {
        actions.push({ type: 'trackStage', issue: t.number, stage: t.stage });
      } else {
        const why = (t.counters && limitReached(t.counters)) ?? stuck(t, now);
        if (why) actions.push({ type: 'needsHuman', issue: t.number, reason: why });
      }
    }

    // A waiting step has no clock: a run that comes between the removal of `needs-human` and
    // the restart must not take the old one and stop the step again.
    if (open && t.type === 'Task' && hasLabel(t, 'needs-human') && t.trackedStage) {
      actions.push({ type: 'stopClock', issue: t.number });
    }

    // The Tester found a step too big: the Planner splits it (06-Pipeline §1.2).
    if (
      open &&
      t.type === 'Task' &&
      hasLabel(t, 'needs-split') &&
      !hasLabel(t, 'planning') &&
      !hasLabel(t, 'needs-human') &&
      released(t, ix.byNumber)
    ) {
      actions.push({ type: 'startPlanner', issue: t.number });
    }

    // needs-spec ends when every Design issue blocking the Task is closed (06-Pipeline §5).
    if (open && hasLabel(t, 'needs-spec')) {
      const designs = t.blockedBy
        .map((n) => ix.byNumber.get(n))
        .filter((b) => b?.type === 'Design');
      if (designs.length > 0 && designs.every(resolved)) {
        actions.push({ type: 'removeLabel', issue: t.number, label: 'needs-spec' });
      }
    }

    // A container closes when it has Tasks and all its children are closed; a Feature with only
    // closed Designs is not planned yet. A Phase is closed by the maintainer.
    const container = t.type === 'Feature' || t.type === 'Bug' || t.type === 'Task';
    if (
      open &&
      container &&
      kids.some((k) => k.type === 'Task') &&
      kids.every((k) => k.state === 'closed')
    ) {
      if (released(t, ix.byNumber)) actions.push({ type: 'closeCompleted', issue: t.number });
    }

    if (open && t.type === 'Phase' && !t.phaseListed) {
      const features = kids.filter((k) => k.type === 'Feature');
      if (features.length > 0 && features.every((f) => f.state === 'closed')) {
        actions.push({ type: 'listPhase', issue: t.number });
      }
    }

    // A dropped Task leaves the Tasks it blocked stuck (05-Planning §7).
    if (t.type === 'Task' && t.state === 'closed' && t.stateReason === 'not_planned') {
      for (const other of issues) {
        if (other.state !== 'open' || other.type !== 'Task' || hasLabel(other, 'needs-human'))
          continue;
        if (effectiveBlockers(other, ix.byNumber).includes(t.number)) {
          actions.push({
            type: 'needsHuman',
            issue: other.number,
            reason: `blocked by #${t.number}, which was closed as not planned`,
          });
        }
      }
    }
  }
  const next = nextRebase(issues);
  if (next) actions.push(next);
  return actions;
}

/**
 * An approved PR that fell behind `main` cannot merge: rebase it and review it again
 * (06-Pipeline §1.1). One at a time, because each merge puts the others behind again.
 * @param {Issue[]} issues @returns {Action|null}
 */
function nextRebase(issues) {
  const approved = issues
    .filter((t) => t.state === 'open' && t.stage === 'review' && t.pr?.approved)
    .filter((t) => !STOPS.some((l) => hasLabel(t, l)));
  // an up-to-date one is in review or about to merge: wait for it
  if (approved.some((t) => !t.pr.behind)) return null;
  const t = approved.sort((x, y) => x.pr.number - y.pr.number)[0];
  if (!t) return null;
  const { number: pr, nodeId, sha } = t.pr;
  return { type: 'rebase', issue: t.number, pr, nodeId, sha };
}

/** The maintainer removed `needs-human`: start the same stage again (06-Pipeline §4). */
export function restart(task) {
  if (task.stage === null) return [];
  return [
    { type: 'resetCounters', issue: task.number },
    { type: 'clearStage', issue: task.number },
    { type: 'setStage', issue: task.number, stage: task.stage },
  ];
}

function stuck(t, now) {
  if (!t.stageSince) return null;
  const hours = (now - new Date(t.stageSince)) / 3_600_000;
  return hours >= STAGE_TIMEOUT_HOURS
    ? `stage ${t.stage} has made no progress for ${Math.floor(hours)} hours`
    : null;
}

/**
 * @param {{rejections: number, ciFixPushes: number, fixesOfOneTest: number, suiteRuns: number}} c
 * @returns {string|null} why the step must stop with `needs-human`
 */
export function limitReached(c) {
  if (c.rejections >= LIMITS.rejections) return `${c.rejections} rejections of the PR`;
  if (c.ciFixPushes >= LIMITS.ciFixPushes) return `${c.ciFixPushes} fix pushes after a red CI run`;
  if (c.fixesOfOneTest >= LIMITS.fixesAfterDiagnosis) {
    return `the same test is still red after ${c.fixesOfOneTest} fixes`;
  }
  if (c.suiteRuns >= LIMITS.suiteRuns) return `${c.suiteRuns} full-suite runs`;
  return null;
}

const MARK = '<!-- pm-status -->';

/**
 * What the Project manager keeps in the status comment of a Task:
 * the clock of the stage, the rejections as they were at the last reset, and the counters
 * GitHub does not record.
 * @typedef {{stage: string|null, since: string|null, base: {rejections: number},
 *   fixes: Record<string, number>, suiteRuns: number, coverageReturns?: number}} Status
 */

/** @returns {Status} */
export const emptyStatus = () => ({
  stage: null,
  since: null,
  base: { rejections: 0 },
  fixes: {},
  suiteRuns: 0,
});

/** @param {Status} s */
export function renderStatus(s) {
  return [
    MARK,
    `Stage: ${s.stage ?? 'none'} since ${s.since ?? 'none'}`,
    `Baseline: rejections ${s.base.rejections}`,
    ...Object.entries(s.fixes).map(([test, n]) => `Fixes of ${test}: ${n} of 3`),
    `Full suite runs: ${s.suiteRuns} of ${LIMITS.suiteRuns}`,
    ...(s.coverageReturns
      ? [`Coverage returns: ${s.coverageReturns} of ${LIMITS.coverageReturns}`]
      : []),
  ].join('\n');
}

/** @returns {Status|null} null if not a status comment */
export function parseStatus(comment) {
  if (!comment.startsWith(MARK)) return null;
  const s = emptyStatus();
  for (const line of comment.split('\n')) {
    const st = /^Stage: (\S+) since (\S+)$/.exec(line);
    if (st) [s.stage, s.since] = [st[1] === 'none' ? null : st[1], st[2] === 'none' ? null : st[2]];
    const b = /^Baseline: rejections (\d+)/.exec(line);
    if (b) s.base = { rejections: Number(b[1]) };
    const f = /^Fixes of (.+): (\d+) of \d+$/.exec(line);
    if (f) s.fixes[f[1]] = Number(f[2]);
    const r = /^Full suite runs: (\d+) of \d+$/.exec(line);
    if (r) s.suiteRuns = Number(r[1]);
    const c = /^Coverage returns: (\d+) of \d+$/.exec(line);
    if (c) s.coverageReturns = Number(c[1]);
  }
  return s;
}

const STOPS = ['needs-human', 'needs-spec', 'needs-split', 'planning'];

/**
 * May a stage job work on this Task now? 07-CI §4: only an open Task whose chain up to its
 * Feature is released, and that is not waiting for anyone.
 * @returns {string|null} why not, or null
 */
export function whyNotStage(number, issues) {
  const ix = index(issues);
  const t = ix.byNumber.get(number);
  if (!t) return `#${number} does not exist`;
  if (t.type !== 'Task') return `#${number} is not a Task`;
  if (t.state !== 'open') return `#${number} is closed`;
  if (!released(t, ix.byNumber)) return `#${number} is not released for agents`;
  const stop = STOPS.find((l) => hasLabel(t, l));
  return stop ? `#${number} has the label ${stop}` : null;
}
