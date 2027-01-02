// The Project manager's decisions (docs/dev/design/basics/05-Planning.md §4–§7,
// 06-Pipeline.md §4–§5, §8). Pure: a snapshot of issues in, a list of actions out. Reading GitHub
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
/** A `deciding` label older than this goes to the maintainer (06-Pipeline §8.1). */
export const DECIDING_TIMEOUT_HOURS = 4;
/** Rejections of a design PR before it goes to the maintainer (06-Pipeline §8.4). */
export const DESIGN_REJECTIONS = 2;
/** `retry` and `answer` verdicts one Task gets (06-Pipeline §8.2). */
export const DECIDER_ANSWERS = 1;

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
 * @property {{number: number, nodeId: string, sha: string, approved: boolean, behind: boolean,
 *   rejected?: boolean, rejections?: number, ciFailed?: boolean}} [pr]
 *                                       of a Task in `review`, or of a released Design:
 *                                       `approved` = auto-merge is on; the rest is of a Design only:
 *                                       `rejected` = changes are requested on the current head
 * @property {string|null} [decidingSince] ISO time the Decider was started
 * @property {boolean} [phaseListed]       the adapter found the merged-PR list in a Phase issue
 */

/** @typedef {{type: 'setStage', issue: number, stage: string}
 *   | {type: 'clearStage', issue: number}
 *   | {type: 'startPlanner', issue: number}  // the adapter adds the label `planning`, then starts it
 *   | {type: 'addLabel' | 'removeLabel', issue: number, label: string}
 *   | {type: 'closeCompleted', issue: number}
 *   | {type: 'listPhase', issue: number}
 *   | {type: 'rebase', issue: number, pr: number, nodeId: string, sha: string, design?: boolean}
 *   | {type: 'stopClock' | 'startDecider' | 'trackDeciding', issue: number}
 *   | {type: 'needsHuman' | 'handOver', issue: number, reason: string}} Action */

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
    !hasLabel(t, 'needs-planning') &&
    !hasLabel(t, 'planning') &&
    // Its Feature or Bug is being planned: new blockers may still come (05-Planning §6).
    !hasLabel(chain(t, ix.byNumber).at(-1), 'needs-planning') &&
    !blocked(t, ix.byNumber)
  );
}

/** startPlanner(i) of 05-Planning §6: the label `needs-planning` asks, the rest are gates. */
function plannable(i, kids, ix) {
  const designs = kids.filter((k) => k.type === 'Design');
  return (
    ['Feature', 'Bug', 'Task'].includes(i.type) &&
    i.state === 'open' &&
    hasLabel(i, 'needs-planning') &&
    !hasLabel(i, 'planning') &&
    !hasLabel(i, 'needs-human') &&
    released(i, ix.byNumber) &&
    !blocked(i, ix.byNumber) &&
    designs.every(resolved) &&
    (i.type !== 'Feature' || designs.length > 0)
  );
}

/** @param {Issue[]} issues @returns {Action[]} */
export function plan(issues, now = new Date()) {
  const ix = index(issues);
  const actions = [];
  const timedOut = new Set();
  for (const t of issues) {
    const kids = ix.children.get(t.number) ?? [];
    const open = t.state === 'open';

    if (ready(t, ix)) actions.push({ type: 'setStage', issue: t.number, stage: 'scout' });

    if (plannable(t, kids, ix)) actions.push({ type: 'startPlanner', issue: t.number });

    // A Task in a stage: start its clock, and stop it at a limit or a timeout (06-Pipeline §4).
    if (open && t.type === 'Task' && t.stage !== null && !hasLabel(t, 'needs-human')) {
      if (t.trackedStage !== t.stage) {
        actions.push({ type: 'trackStage', issue: t.number, stage: t.stage });
      } else {
        const limit = t.counters && limitReached(t.counters);
        const why = limit ?? stuck(t, now);
        if (why) actions.push({ type: 'needsHuman', issue: t.number, reason: why });
        if (why && !limit) timedOut.add(t.number);
      }
    }

    // A waiting step has no clock: a run that comes between the removal of `needs-human` and
    // the restart must not take the old one and stop the step again.
    if (open && t.type === 'Task' && hasLabel(t, 'needs-human') && t.trackedStage) {
      actions.push({ type: 'stopClock', issue: t.number });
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

    // A container closes when it has Tasks, all its children are closed and nothing is left to
    // plan (05-Planning §3). A Phase is closed by the maintainer.
    const container = t.type === 'Feature' || t.type === 'Bug' || t.type === 'Task';
    if (
      open &&
      container &&
      kids.some((k) => k.type === 'Task') &&
      kids.every((k) => k.state === 'closed') &&
      !hasLabel(t, 'needs-planning')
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
  // No job runs for a stage that timed out, and no event follows: the Decider can start now. At a
  // limit the stage job may still run, and its end starts the Project manager.
  const labelled = issues.map((i) =>
    timedOut.has(i.number) ? { ...i, labels: [...i.labels, 'needs-human'] } : i,
  );
  const decider = deciderActions(labelled, ix, now);
  actions.push(...decider);
  const handedOver = new Set(decider.filter((a) => a.type === 'handOver').map((a) => a.issue));
  const next = nextRebase(issues.filter((i) => !handedOver.has(i.number)));
  if (next) actions.push(next);
  return actions;
}

/**
 * decidable(i) of 06-Pipeline §8.1, plus: a Design with a PR waits for its review and CI until
 * the Controller rejects it.
 */
export function decidable(i, byNumber) {
  if (i.state !== 'open' || hasLabel(i, 'for-maintainer') || hasLabel(i, 'deciding')) return false;
  if (!released(i, byNumber)) return false;
  if (i.type === 'Design') {
    return i.blockedBy.every((n) => resolved(byNumber.get(n))) && (!i.pr || i.pr.rejected);
  }
  return i.type === 'Task' && hasLabel(i, 'needs-human') && !hasLabel(i, 'planning');
}

/** Why an open issue must leave the Decider's hands, or null. */
function deciderFailed(i, now) {
  if (i.state !== 'open' || hasLabel(i, 'for-maintainer')) return null;
  if (i.type === 'Design' && i.pr) {
    if (i.pr.rejections >= DESIGN_REJECTIONS)
      return `${i.pr.rejections} rejections of the design PR`;
    if (i.pr.approved && !i.pr.behind && i.pr.ciFailed) {
      return `the approved design PR #${i.pr.number} has red CI`;
    }
  }
  if (hasLabel(i, 'deciding') && i.decidingSince) {
    const hours = (now - new Date(i.decidingSince)) / 3_600_000;
    if (hours >= DECIDING_TIMEOUT_HOURS) {
      return `the Decider has made no progress for ${Math.floor(hours)} hours`;
    }
  }
  return null;
}

/** Hand over what failed, then start the Decider on one issue (06-Pipeline §8.1). */
function deciderActions(issues, ix, now) {
  const actions = [];
  for (const i of issues) {
    const reason = deciderFailed(i, now);
    if (reason) actions.push({ type: 'handOver', issue: i.number, reason });
    else if (i.state === 'open' && hasLabel(i, 'deciding') && !i.decidingSince) {
      actions.push({ type: 'trackDeciding', issue: i.number });
    }
  }
  if (issues.some((i) => i.state === 'open' && hasLabel(i, 'deciding'))) return actions;

  const handedOver = new Set(actions.map((a) => a.issue));
  // a second design would edit the docs an open design PR edits
  const designInFlight = issues.some(
    (i) =>
      i.type === 'Design' &&
      i.state === 'open' &&
      i.pr &&
      !i.pr.rejected &&
      !hasLabel(i, 'for-maintainer'),
  );
  const open = issues.filter((i) => i.state === 'open');
  const blocks = (i) =>
    open.filter((o) => effectiveBlockers(o, ix.byNumber).includes(i.number)).length;
  const [first] = open
    .filter((i) => decidable(i, ix.byNumber) && !handedOver.has(i.number))
    .filter((i) => !(designInFlight && i.type === 'Design' && !i.pr))
    .map((i) => ({ number: i.number, blocks: blocks(i) }))
    .sort((a, b) => b.blocks - a.blocks || a.number - b.number);
  if (first) actions.push({ type: 'startDecider', issue: first.number });
  return actions;
}

/**
 * An approved PR that fell behind `main` cannot merge: rebase it and review it again
 * (06-Pipeline §1.1, §8.4). One at a time, because each merge puts the others behind again.
 * @param {Issue[]} issues @returns {Action|null}
 */
function nextRebase(issues) {
  const approved = issues.filter((i) => {
    if (i.state !== 'open' || !i.pr?.approved) return false;
    if (i.type === 'Design') return !hasLabel(i, 'for-maintainer');
    return i.stage === 'review' && !STOPS.some((l) => hasLabel(i, l));
  });
  // an up-to-date one is in review or about to merge: wait for it
  if (approved.some((i) => !i.pr.behind)) return null;
  const first = approved
    .filter((i) => !hasLabel(i, 'deciding'))
    .sort((x, y) => x.pr.number - y.pr.number)[0];
  if (!first) return null;
  const { number: pr, nodeId, sha } = first.pr;
  return {
    type: 'rebase',
    issue: first.number,
    pr,
    nodeId,
    sha,
    ...(first.type === 'Design' ? { design: true } : {}),
  };
}

/** `needs-human` was removed: start the same stage again (06-Pipeline §4). */
export function restart(task) {
  const actions = hasLabel(task, 'for-maintainer')
    ? [{ type: 'removeLabel', issue: task.number, label: 'for-maintainer' }]
    : [];
  if (task.stage === null) return actions;
  return [
    ...actions,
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
 *   fixes: Record<string, number>, suiteRuns: number, coverageReturns?: number,
 *   decidingSince?: string, decided?: number, endedEarly?: string}} Status
 *   `endedEarly`: the stage that was started again because its job ended without a next stage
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
    ...(s.decidingSince ? [`Deciding since: ${s.decidingSince}`] : []),
    ...(s.decided ? [`Decided: ${s.decided} of ${DECIDER_ANSWERS}`] : []),
    ...(s.endedEarly ? [`Ended early: ${s.endedEarly}`] : []),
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
    const d = /^Deciding since: (\S+)$/.exec(line);
    if (d) s.decidingSince = d[1];
    const a = /^Decided: (\d+) of \d+$/.exec(line);
    if (a) s.decided = Number(a[1]);
    const e = /^Ended early: (\S+)$/.exec(line);
    if (e) s.endedEarly = e[1];
  }
  return s;
}

const STOPS = ['needs-human', 'needs-spec', 'needs-planning', 'planning'];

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
