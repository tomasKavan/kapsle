// The observer page's view of the pipeline: REST answers in, what to draw out. Pure, no network.
// The rules are the Project manager's own (../pm), so the page cannot drift from them.

import { ROLE_OF, STAGES, effectiveBlockers, index, parseStatus } from '../pm/core.mjs';
import { toIssue } from '../pm/github.mjs';

/** Only these may tell the page why a step is stuck (AGENTS.md, general rule 9). */
export const TRUSTED = ['tomasKavan', 'kapsle-agent[bot]', 'kapsle-controller[bot]'];
export const WORKFLOWS = ['agent-plan', 'agent-stage', 'agent-review', 'agent-decide'];
export const COLUMNS = ['queue', ...STAGES];

const labelsOf = (raw) => raw.labels.map((l) => (typeof l === 'string' ? l : l.name));
const STUCK = ['needs-human', 'needs-spec', 'for-maintainer'];
const isStuck = (labels) => STUCK.some((l) => labels.includes(l));

/** Which issues are worth a request for their comments. */
export function needsComments(raw) {
  if (raw.pull_request || raw.state !== 'open') return false;
  return isStuck(labelsOf(raw)) || (raw.type?.name === 'Task' && raw.comments > 0);
}

/** Only an open issue with an open blocker is worth a request for its blockers. */
export const needsBlockers = (raw) =>
  !raw.pull_request &&
  raw.state === 'open' &&
  (raw.issue_dependencies_summary?.blocked_by ?? 0) > 0;

const line = (body, name) =>
  new RegExp(`\\*\\*${name}:\\*\\*\\s*(.+)`).exec(body)?.[1].trim() ?? null;

/** What the trusted comments of a Task say: status, last report, why it is stuck. */
export function readComments(comments) {
  const out = { status: null, report: null, stuckOn: null, recommendation: null };
  for (const c of comments) {
    if (!TRUSTED.includes(c.user?.login)) continue;
    const body = c.body.replace(/\r/g, '');
    out.status = parseStatus(body) ?? out.status;
    const report = /^\*\*\[([^\]]+)\]\*\*\s*(.*)/.exec(body);
    if (report) out.report = { who: report[1], text: report[2], url: c.html_url };
    if (body.startsWith('**Needs human**')) {
      out.stuckOn = line(body, 'Stuck on');
      out.recommendation = line(body, 'Recommendation');
    }
  }
  return out;
}

export function parseRunTitle(run, byTitle) {
  // `run-name` of the agent workflows: "<stage> #<issue> <title>". Older runs carry the title only.
  const m = /^(\w+) #(\d+) /.exec(run.display_title);
  if (m) return { stage: STAGES.includes(m[1]) ? m[1] : null, issue: Number(m[2]) };
  return { stage: null, issue: byTitle.get(run.display_title) ?? null };
}

export function agentRuns(runs, issues) {
  const byTitle = new Map(issues.map((i) => [i.title, i.number]));
  return runs
    .filter((r) => WORKFLOWS.includes(r.name) && r.conclusion !== 'skipped')
    .map((r) => {
      const { stage, issue } = parseRunTitle(r, byTitle);
      const role =
        { 'agent-plan': 'Planner', 'agent-review': 'Controller', 'agent-decide': 'Decider' }[
          r.name
        ] ??
        ROLE_OF[stage] ??
        null;
      const running = r.status !== 'completed';
      return {
        role,
        stage,
        issue,
        url: r.html_url,
        result: running ? r.status : r.conclusion,
        running,
        started: r.run_started_at,
        ended: running ? null : r.updated_at,
      };
    })
    .sort((a, b) => b.started.localeCompare(a.started));
}

function prOf(number, pulls, prRuns) {
  const closes = new RegExp(`\\bCloses #${number}\\b`, 'i');
  const pr = pulls.find((p) => closes.test(p.body ?? ''));
  if (!pr) return null;
  const run = prRuns
    .filter((r) => r.head_sha === pr.head.sha)
    .sort((a, b) => b.run_started_at.localeCompare(a.run_started_at))[0];
  const ci = !run ? null : run.status === 'completed' ? run.conclusion : 'running';
  return { number: pr.number, url: pr.html_url, draft: pr.draft, ci };
}

/**
 * @param {{raws: object[], blockedBy: Map<number, number[]>, comments: Map<number, object[]>,
 *   pulls: object[], runs: object[], prRuns: object[]}} data
 */
export function buildModel({ raws, blockedBy, comments, pulls, runs, prRuns }) {
  const issues = raws
    .filter((r) => !r.pull_request)
    .map((r) => ({
      ...toIssue(r, blockedBy.get(r.number) ?? []),
      title: r.title,
      url: r.html_url,
      milestone: r.milestone?.title ?? null,
      notes: readComments(comments.get(r.number) ?? []),
    }));
  const ix = index(issues);
  const open = (n) => ix.byNumber.get(n)?.state !== 'closed';
  const blockers = (i) => effectiveBlockers(i, ix.byNumber).filter(open);
  const kids = (i, type) => (ix.children.get(i.number) ?? []).filter((k) => k.type === type);
  const featureOf = (i) => {
    for (let at = i, n = 0; at && n < 20; at = ix.byNumber.get(at.parent), n++) {
      if (at.type === 'Feature' || at.type === 'Bug') return at;
    }
    return null;
  };

  // Anonymous requests get no issue fields, so the status comment stands in for `Stage`.
  const stageOf = (i) => i.stage ?? i.notes.status?.stage ?? null;

  const tasks = issues
    .filter((i) => i.type === 'Task' && i.state === 'open' && kids(i, 'Task').length === 0)
    .map((i) => {
      const stage = stageOf(i);
      return {
        ...i,
        column: stage ?? 'queue',
        stage,
        since: i.notes.status?.stage === stage ? i.notes.status.since : null,
        stuck: isStuck(i.labels),
        blockers: blockers(i),
        feature: featureOf(i),
        pr: prOf(i.number, pulls, prRuns),
      };
    });

  const waiting = [];
  for (const i of issues.filter((x) => x.state === 'open')) {
    // `needs-human` on a Task waits for the Decider (06-Pipeline §8), elsewhere for him
    const kind = i.labels.includes('for-maintainer')
      ? 'for-maintainer'
      : i.type !== 'Task' && i.labels.includes('needs-human')
        ? 'needs-human'
        : null;
    if (kind) {
      waiting.push({ kind, issue: i, stage: stageOf(i), pr: prOf(i.number, pulls, prRuns) });
    } else if (i.type === 'Design' && i.devProcess !== 'Released for agents') {
      // a released Design is the Decider's
      const blocks = issues.filter((x) => x.state === 'open' && x.blockedBy.includes(i.number));
      const parent = ix.byNumber.get(i.parent);
      // A released Feature is not planned until its Designs are closed (05-Planning §6).
      const holds = parent?.devProcess === 'Released for agents' && parent.state === 'open';
      if (blocks.length > 0 || holds)
        waiting.push({ kind: 'design', issue: i, blocks: blocks.length ? blocks : [parent] });
    } else if (i.type === 'Phase') {
      const features = kids(i, 'Feature');
      if (features.length > 0 && features.every((f) => f.state === 'closed')) {
        waiting.push({ kind: 'phase', issue: i });
      }
    }
  }
  const order = ['for-maintainer', 'needs-human', 'phase', 'design'];
  waiting.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));

  const leafTasks = (i) =>
    kids(i, 'Task').flatMap((t) => (kids(t, 'Task').length ? leafTasks(t) : [t]));
  const feature = (f) => {
    const leaves = leafTasks(f).filter((t) => t.stateReason !== 'not_planned');
    return {
      ...f,
      done: leaves.filter((t) => t.state === 'closed').length,
      total: leaves.length,
      blockers: blockers(f),
      released: f.devProcess === 'Released for agents',
      openDesigns: kids(f, 'Design').filter((d) => d.state === 'open'),
    };
  };
  const byNumber = (a, b) => a.number - b.number;
  const phases = issues
    .filter((i) => i.type === 'Phase')
    .sort(byNumber)
    .map((p) => ({ ...p, features: kids(p, 'Feature').sort(byNumber).map(feature) }));
  const loose = issues
    .filter(
      (i) =>
        (i.type === 'Feature' || i.type === 'Bug') &&
        i.state === 'open' &&
        ix.byNumber.get(i.parent)?.type !== 'Phase',
    )
    .sort(byNumber)
    .map(feature);
  if (loose.length) phases.push({ number: null, title: 'Outside a Phase', features: loose });

  return { waiting, tasks, runs: agentRuns([...runs], issues), phases, issues };
}
