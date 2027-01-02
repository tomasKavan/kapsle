// The Project manager's contact with GitHub: REST only, with the issue fields of 07-CI.md §5.2.
// Reading turns the API's issues into the snapshot `core.mjs` wants; acting turns an action of
// `core.mjs` into REST calls.

import {
  DECIDER_ANSWERS,
  LIMITS,
  emptyStatus,
  index,
  parseStatus,
  released,
  renderStatus,
  whyNotStage,
} from './core.mjs';

export const FIELD = { devProcess: 51731191, stage: 51740383 };
const VERSION = '2026-03-10';
const API = 'https://api.github.com';

/** @param {{repo: string, token: string, fetch?: typeof fetch}} o */
export function makeApi({ repo, token, fetch: f = fetch }) {
  async function call(method, path, body, root = `/repos/${repo}`) {
    const res = await f(`${API}${root}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': VERSION,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return null;
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res.json();
  }
  async function list(path) {
    const out = [];
    for (let page = 1; ; page++) {
      const sep = path.includes('?') ? '&' : '?';
      const items = await call('GET', `${path}${sep}per_page=100&page=${page}`);
      out.push(...items);
      if (items.length < 100) return out;
    }
  }
  return {
    repo,
    get: (p) => call('GET', p),
    search: (q) => call('GET', `/issues?q=${encodeURIComponent(q)}`, undefined, '/search'),
    list,
    post: (p, b) => call('POST', p, b),
    patch: (p, b) => call('PATCH', p, b),
    del: (p) => call('DELETE', p),
    async graphql(query, variables) {
      const { errors } = await call('POST', '/graphql', { query, variables }, '');
      if (errors) throw new Error(errors.map((e) => e.message).join('; '));
    },
  };
}

const fieldValue = (raw, name) =>
  raw.issue_field_values?.find((v) => v.issue_field_name === name)?.single_select_option?.name ??
  null;

/** One REST issue → the snapshot's Issue. `blockedBy` comes from a separate call. */
export function toIssue(raw, blockedBy = []) {
  const parent = /\/issues\/(\d+)$/.exec(raw.parent_issue_url ?? '')?.[1];
  return {
    number: raw.number,
    type: raw.type?.name ?? null,
    state: raw.state,
    stateReason: raw.state_reason ?? null,
    parent: parent ? Number(parent) : null,
    blockedBy,
    labels: raw.labels.map((l) => (typeof l === 'string' ? l : l.name)),
    devProcess: fieldValue(raw, 'Dev process'),
    stage: fieldValue(raw, 'Stage'),
  };
}

/** The stages in which the PR is meant to be green. Before them it is red by design. */
const CI_COUNTED = ['freeze', 'docs', 'review'];

/**
 * The counters GitHub records (06-Pipeline §4), from a PR's reviews, commits and CI runs.
 * CI fix pushes are those of the running stage: `stage` started at `since`.
 */
export function countFromHistory({ reviews, commits, runs, stage, since }) {
  const rejections = reviews.filter((r) => r.state === 'CHANGES_REQUESTED').length;
  const inStage = (r) => CI_COUNTED.includes(stage) && new Date(r.created_at) >= new Date(since);
  const red = runs
    .filter((r) => r.name === 'pr' && r.conclusion === 'failure' && inStage(r))
    .sort((x, y) => x.created_at.localeCompare(y.created_at))[0];
  let ciFixPushes = 0;
  if (red) {
    const at = commits.findIndex((c) => c.sha === red.head_sha);
    ciFixPushes =
      at >= 0
        ? commits.length - 1 - at
        : commits.filter((c) => c.commit.committer.date > red.created_at).length;
  }
  return { rejections, ciFixPushes };
}

/**
 * The repository is public: anyone can comment or review, and anyone can open a PR from a fork
 * that says `Closes #N`. Only the Apps and the maintainer count, and only a branch here.
 */
const APPS = ['kapsle-agent[bot]', 'kapsle-controller[bot]'];
const fromApp = (comment) => APPS.includes(comment.user?.login);

const isHere = (api, repository) => repository?.full_name?.toLowerCase() === api.repo.toLowerCase();

const openPulls = async (api) =>
  (await api.list('/pulls?state=open')).filter((p) => isHere(api, p.head.repo));

/** The reviews that count: the Controller's and the maintainer's. Anyone can post one. */
const reviewsOf = async (api, pr) => {
  const maintainer = api.repo.split('/')[0];
  return (await api.list(`/pulls/${pr}/reviews`)).filter(
    (r) => fromApp(r) || r.user?.login === maintainer,
  );
};

const prRuns = async (api, query) =>
  (await api.get(`/actions/runs?event=pull_request&${query}&per_page=100`)).workflow_runs.filter(
    (r) => isHere(api, r.head_repository),
  );

const prOf = (issue, pulls) =>
  pulls.find((p) => new RegExp(`\\bCloses #${issue}\\b`, 'i').test(p.body ?? ''));

const openPrOf = async (api, issue) => prOf(issue, await openPulls(api));

/** The last review that decided something: a comment does not. */
const lastDecision = (reviews) => reviews.filter((r) => r.state !== 'COMMENTED').at(-1);

const rejectionsIn = (reviews) => reviews.filter((r) => r.state === 'CHANGES_REQUESTED').length;

/** The PR of a released Design: its review, its CI and whether it is behind. */
async function designPr(api, pr, base) {
  const [plain, reviews, runs] = await Promise.all([
    reviewPr(api, pr),
    reviewsOf(api, pr.number),
    prRuns(api, `head_sha=${pr.head.sha}`),
  ]);
  const last = lastDecision(reviews);
  const ci = runs
    .filter((r) => r.name === 'pr')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return {
    ...plain,
    rejected: last?.state === 'CHANGES_REQUESTED' && last.commit_id === pr.head.sha,
    rejections: rejectionsIn(reviews) - base,
    ciFailed: ci?.conclusion === 'failure',
  };
}

/** The PR of a Task in `review`, and whether it is behind its base. */
async function reviewPr(api, pr) {
  const { behind_by } = await api.get(`/compare/${pr.base.ref}...${pr.head.sha}`);
  return {
    number: pr.number,
    nodeId: pr.node_id,
    sha: pr.head.sha,
    approved: Boolean(pr.auto_merge),
    behind: behind_by > 0,
  };
}

async function historyOf(api, issue, pulls, { stage, since }) {
  const pr = prOf(issue, pulls);
  if (!pr) return { rejections: 0, ciFixPushes: 0 };
  const [reviews, commits, runs] = await Promise.all([
    reviewsOf(api, pr.number),
    api.list(`/pulls/${pr.number}/commits`),
    prRuns(api, `branch=${encodeURIComponent(pr.head.ref)}`),
  ]);
  return countFromHistory({ reviews, commits, runs, stage, since });
}

const STATUS_MARK = '<!-- pm-status -->';

/** The status comment of a Task, kept by the Project manager. */
export async function findStatus(api, issue) {
  const comment = (await api.list(`/issues/${issue}/comments`)).find(
    (c) => fromApp(c) && c.body.startsWith(STATUS_MARK),
  );
  return { id: comment?.id ?? null, status: comment ? parseStatus(comment.body) : null };
}

export async function saveStatus(api, issue, id, status) {
  const body = renderStatus(status);
  if (id) await api.patch(`/issues/comments/${id}`, { body });
  else await api.post(`/issues/${issue}/comments`, { body });
}

const now = () => new Date().toISOString();

const parentOf = (raw) => toIssue(raw).parent;

/**
 * One issue and its parents, without blockers and clocks: all that `gate` and `restart` need.
 * A stage job reading the whole repository would use up the API rate limit.
 */
export async function loadChain(api, number) {
  const issues = [];
  for (let n = number; n !== null && issues.length < 20; n = issues.at(-1).parent) {
    issues.push(toIssue(await api.get(`/issues/${n}`)));
  }
  return issues;
}

/**
 * The issues whose blockers matter: the open ones and everything above them.
 * One API call each, so the rest are left out.
 */
function openChains(raws) {
  const byNumber = new Map(raws.map((r) => [r.number, r]));
  const out = new Set();
  for (const open of raws.filter((r) => r.state === 'open')) {
    for (let r = open; r && !out.has(r.number); r = byNumber.get(parentOf(r))) out.add(r.number);
  }
  return out;
}

/** Every issue of the repository, pull requests excluded. */
export async function loadSnapshot(api) {
  const raws = (await api.list('/issues?state=all')).filter((r) => !r.pull_request);
  const wanted = openChains(raws);
  const issues = [];
  for (const raw of raws) {
    const blockedBy =
      // `blocked_by` counts open blockers only; a blocker closed as not planned still blocks.
      wanted.has(raw.number) && (raw.issue_dependencies_summary?.total_blocked_by ?? 0) > 0
        ? (await api.list(`/issues/${raw.number}/dependencies/blocked_by`)).map((b) => b.number)
        : [];
    issues.push(toIssue(raw, blockedBy));
  }
  await addClocks(api, issues);
  await addDecider(api, issues);
  return issues;
}

/** Open Tasks in a stage get their clock and counters from the status comment and GitHub. */
async function addClocks(api, issues) {
  const working = issues.filter((i) => i.type === 'Task' && i.state === 'open' && i.stage);
  if (working.length === 0) return;
  const pulls = await openPulls(api);
  for (const t of working) {
    const { status } = await findStatus(api, t.number);
    const st = status ?? emptyStatus();
    const raw = await historyOf(api, t.number, pulls, st);
    const pr = t.stage === 'review' && prOf(t.number, pulls);
    if (pr) t.pr = await reviewPr(api, pr);
    t.trackedStage = st.stage;
    t.stageSince = st.since;
    t.counters = {
      rejections: raw.rejections - st.base.rejections,
      ciFixPushes: raw.ciFixPushes,
      fixesOfOneTest: Math.max(0, ...Object.values(st.fixes)),
      suiteRuns: st.suiteRuns,
    };
  }
}

/** What the Decider rules need: its clock, and the PRs of the released Designs. */
async function addDecider(api, issues) {
  const open = issues.filter((i) => i.state === 'open');
  const { byNumber } = index(issues);
  const designs = open.filter((i) => i.type === 'Design' && released(i, byNumber));
  const deciding = open.filter((i) => i.labels.includes('deciding'));
  if (designs.length === 0 && deciding.length === 0) return;
  const pulls = designs.length > 0 ? await openPulls(api) : [];
  for (const i of new Set([...designs, ...deciding])) {
    const st = (await findStatus(api, i.number)).status ?? emptyStatus();
    i.decidingSince = st.decidingSince ?? null;
    const pr = i.type === 'Design' && prOf(i.number, pulls);
    if (pr) i.pr = await designPr(api, pr, st.base.rejections);
  }
}

/** Change the status comment of an issue; creates it if there is none. */
async function updateStatus(api, issue, change) {
  const { id, status } = await findStatus(api, issue);
  const st = { ...(status ?? emptyStatus()) };
  change(st);
  await saveStatus(api, issue, id, st);
}

const addLabel = (api, n, label) => api.post(`/issues/${n}/labels`, { labels: [label] });
const removeLabel = (api, n, label) => api.del(`/issues/${n}/labels/${encodeURIComponent(label)}`);
const clearStage = (api, n) => api.del(`/issues/${n}/issue-field-values/${FIELD.stage}`);

async function startDecider(api, n) {
  // the clock first, so the label never meets an old one
  await updateStatus(api, n, (st) => {
    st.decidingSince = now();
  });
  await addLabel(api, n, 'deciding');
}

/**
 * The issue waits for the maintainer: `for-maintainer` on, `deciding` off. The rejections of a
 * design PR start from zero again when he gives it back.
 */
async function toMaintainer(api, issue) {
  const n = issue.number;
  const pr = issue.type === 'Design' && (await openPrOf(api, n));
  const rejections = pr ? rejectionsIn(await reviewsOf(api, pr.number)) : null;
  await updateStatus(api, n, (st) => {
    delete st.decidingSince;
    if (rejections !== null) st.base = { rejections };
  });
  await addLabel(api, n, 'for-maintainer');
  if (issue.labels.includes('deciding')) await removeLabel(api, n, 'deciding');
}

async function handOver(api, issue, reason) {
  await toMaintainer(api, issue);
  const maintainer = api.repo.split('/')[0];
  await api.post(`/issues/${issue.number}/comments`, {
    body: `**Needs human** — #${issue.number}\n**Stuck on:** ${reason}\n@${maintainer}`,
  });
  return `#${issue.number}: for-maintainer (${reason})`;
}

/**
 * The Decider's verdict (06-Pipeline §8.2), enforced here: the trial mode (§8.5) and the one
 * answer a Task gets hold whatever the agent asks for.
 * @returns {Promise<{message: string, stop: boolean}>} `stop`: refused, nothing changed
 */
export async function recordVerdict(api, number, verdict, mode) {
  const issue = toIssue(await api.get(`/issues/${number}`));
  const refuse = (why) => ({ message: `#${number}: refused — ${why}`, stop: true });
  if (mode !== 'decide' || verdict === 'human') {
    await toMaintainer(api, issue);
    const why = verdict === 'human' ? '' : ` (trial mode: \`${verdict}\` not applied)`;
    return { message: `#${number}: for-maintainer${why}`, stop: false };
  }
  if (issue.type !== 'Task' || !issue.labels.includes('needs-human')) {
    return refuse(`\`${verdict}\` is for a Task with needs-human`);
  }
  if (verdict === 'spec') {
    const blockers = await api.list(`/issues/${number}/dependencies/blocked_by`);
    if (!blockers.some((b) => b.type?.name === 'Design' && b.state === 'open')) {
      return refuse('create the Design issue and make the Task blocked by it first');
    }
    if (issue.stage) await clearStage(api, number);
    await addLabel(api, number, 'needs-spec');
  } else {
    const { status } = await findStatus(api, number);
    if ((status?.decided ?? 0) >= DECIDER_ANSWERS) {
      return refuse('this Task had its answer; the only verdict is `human`');
    }
    await updateStatus(api, number, (st) => {
      st.decided = (st.decided ?? 0) + 1;
    });
  }
  await updateStatus(api, number, (st) => {
    delete st.decidingSince;
  });
  if (issue.labels.includes('deciding')) await removeLabel(api, number, 'deciding');
  // last: its removal starts the Project manager
  await removeLabel(api, number, 'needs-human');
  return { message: `#${number}: ${verdict}`, stop: false };
}

/**
 * What the job `agent-decide` has to do: run the Decider, the Controller, or both.
 * A design PR that waits for a review (after a rebase) needs the Controller only.
 * @returns {Promise<{decide: boolean, review: boolean}>}
 */
export async function decideJob(api, number, mode) {
  const chain = await loadChain(api, number);
  const issue = chain[0];
  const { byNumber } = index(chain);
  const why =
    (issue.state !== 'open' && 'is closed') ||
    (!released(issue, byNumber) && 'is not released for agents') ||
    (!issue.labels.includes('deciding') && 'has no label deciding') ||
    (issue.labels.includes('for-maintainer') && 'waits for the maintainer') ||
    (issue.type !== 'Design' &&
      !(issue.type === 'Task' && issue.labels.includes('needs-human')) &&
      'is no Design and no Task with needs-human');
  if (why) throw new Error(`#${number} ${why}`);
  if (issue.type !== 'Design' || mode !== 'decide') return { decide: true, review: false };
  const pr = await openPrOf(api, number);
  if (!pr) return { decide: true, review: true };
  const last = lastDecision(await reviewsOf(api, pr.number));
  const rejected = last?.state === 'CHANGES_REQUESTED' && last.commit_id === pr.head.sha;
  return { decide: rejected, review: true };
}

/** The number of the design PR to review, or null: none, or the issue was handed over. */
export async function designPrNumber(api, number) {
  const issue = toIssue(await api.get(`/issues/${number}`));
  if (issue.labels.includes('for-maintainer')) return null;
  return (await openPrOf(api, number))?.number ?? null;
}

/**
 * The head of a PR when its last review approved exactly that commit, or null. An approval can
 * survive a rebase (06-Pipeline §1.1), so GitHub's review decision alone is not enough.
 */
export async function approvedHead(api, number) {
  const { head } = await api.get(`/pulls/${number}`);
  const last = lastDecision(await reviewsOf(api, number));
  return last?.state === 'APPROVED' && last.commit_id === head.sha ? head.sha : null;
}

/**
 * The end of the job `agent-decide`: whatever the agents left behind without a result goes to
 * the maintainer now, so the Project manager does not start the same work again and again.
 */
export async function settle(api, number) {
  const issue = toIssue(await api.get(`/issues/${number}`));
  const done = `#${number}: settled`;
  if (issue.state !== 'open' || issue.labels.includes('for-maintainer')) return done;
  if (issue.type === 'Task') {
    if (!issue.labels.includes('needs-human')) return done;
    return handOver(api, issue, 'the Decider ended without a verdict');
  }
  const pr = await openPrOf(api, number);
  if (!pr) return handOver(api, issue, 'the Decider ended without a design PR');
  const last = lastDecision(await reviewsOf(api, pr.number));
  if (last?.commit_id !== pr.head.sha) {
    return handOver(api, issue, `the design PR #${pr.number} got no review`);
  }
  return done;
}

/**
 * The end of a stage job (06-Pipeline §4). The agent's last act sets the next stage or a label
 * that stops the step. If it did neither, the same stage starts once more; the second time in a
 * row the step gets `needs-human`.
 */
export async function endStage(api, number, stage) {
  const chain = await loadChain(api, number);
  const { status } = await findStatus(api, number);
  if (whyNotStage(number, chain) || chain[0].stage !== stage) {
    if (status?.endedEarly) {
      await updateStatus(api, number, (st) => {
        delete st.endedEarly;
      });
    }
    return `#${number}: ${stage} ended as it should`;
  }
  if (status?.endedEarly === stage) {
    const reason = `stage ${stage} ended twice without a next stage`;
    return execute(api, { type: 'needsHuman', issue: number, reason }, chain);
  }
  await updateStatus(api, number, (st) => {
    Object.assign(st, { stage, since: now(), endedEarly: stage });
  });
  await execute(api, { type: 'clearStage', issue: number }, chain);
  await execute(api, { type: 'setStage', issue: number, stage }, chain);
  return `#${number}: ${stage} ended without a next stage, started again`;
}

const needsHumanComment = (a, issue) =>
  [
    `**Needs human** — step #${a.issue}, stage ${issue?.stage ?? 'none'}`,
    `**Stuck on:** ${a.reason}`,
  ].join('\n');

/**
 * Do one action. `startPlanner` is the label `planning`: the workflow `agent-plan` starts on it.
 * @returns {string} what was done, for the log
 */
export async function execute(api, a, issues) {
  const n = a.issue;
  const issue = issues.find((i) => i.number === n);
  switch (a.type) {
    case 'setStage':
      // A start at `scout` is a new start: `needs-spec` clears `Stage` and leaves the old clock.
      if (a.stage === 'scout') await stopClock(api, n);
      await api.post(`/issues/${n}/issue-field-values`, {
        issue_field_values: [{ field_id: FIELD.stage, value: a.stage }],
      });
      return `#${n}: Stage = ${a.stage}`;
    case 'clearStage':
      await clearStage(api, n);
      return `#${n}: Stage cleared`;
    case 'trackStage': {
      const { id, status } = await findStatus(api, n);
      await saveStatus(api, n, id, { ...(status ?? emptyStatus()), stage: a.stage, since: now() });
      return `#${n}: clock started for ${a.stage}`;
    }
    case 'stopClock':
      await stopClock(api, n);
      return `#${n}: clock stopped`;
    case 'resetCounters': {
      const { id, status } = await findStatus(api, n);
      const st = { ...emptyStatus(), stage: status?.stage ?? null, since: now() };
      // the Decider's answer counts for the life of the Task (06-Pipeline §8.2)
      if (status?.decided) st.decided = status.decided;
      const { rejections } = await historyOf(api, n, await openPulls(api), st);
      await saveStatus(api, n, id, { ...st, base: { rejections } });
      return `#${n}: counters reset`;
    }
    case 'rebase':
      return rebase(api, a, issues);
    case 'startPlanner':
      await api.post(`/issues/${n}/labels`, { labels: ['planning'] });
      return `#${n}: Planner started (label planning)`;
    case 'startDecider':
      await startDecider(api, n);
      return `#${n}: Decider started (label deciding)`;
    case 'trackDeciding':
      await updateStatus(api, n, (st) => {
        st.decidingSince = now();
      });
      return `#${n}: clock started for the Decider`;
    case 'handOver':
      return handOver(api, issue, a.reason);
    case 'addLabel':
      await addLabel(api, n, a.label);
      return `#${n}: +${a.label}`;
    case 'removeLabel':
      await removeLabel(api, n, a.label);
      return `#${n}: -${a.label}`;
    case 'closeCompleted':
      await api.patch(`/issues/${n}`, { state: 'closed', state_reason: 'completed' });
      return `#${n}: closed as completed`;
    case 'needsHuman':
      // before the label, so a removal of the label never meets the old clock
      await stopClock(api, n);
      await api.post(`/issues/${n}/labels`, { labels: ['needs-human'] });
      await api.post(`/issues/${n}/comments`, { body: needsHumanComment(a, issue) });
      return `#${n}: needs-human (${a.reason})`;
    case 'listPhase':
      return listPhase(api, n, issues);
    default:
      throw new Error(`unknown action ${JSON.stringify(a)}`);
  }
}

/** Forget the running stage: the next run starts a new clock. The counters stay. */
async function stopClock(api, issue) {
  const { id, status } = await findStatus(api, issue);
  if (status?.stage) await saveStatus(api, issue, id, { ...status, stage: null, since: null });
}

const DISABLE_AUTO_MERGE = `mutation ($id: ID!) {
  disablePullRequestAutoMerge(input: {pullRequestId: $id}) {
    clientMutationId
  }
}`;

const ENABLE_AUTO_MERGE = `mutation ($id: ID!, $sha: GitObjectID!) {
  enablePullRequestAutoMerge(input: {pullRequestId: $id, expectedHeadOid: $sha, mergeMethod: SQUASH}) {
    clientMutationId
  }
}`;

const UPDATE_BRANCH = `mutation ($id: ID!, $sha: GitObjectID!) {
  updatePullRequestBranch(input: {pullRequestId: $id, expectedHeadOid: $sha, updateMethod: REBASE}) {
    clientMutationId
  }
}`;

/**
 * Rebase the PR on its base and review it again. Auto-merge goes off first: the approval may
 * survive the push, and only the new review turns it on again (06-Pipeline §1.1).
 */
async function rebase(api, a, issues) {
  const n = a.issue;
  await api.graphql(DISABLE_AUTO_MERGE, { id: a.nodeId });
  try {
    await api.graphql(UPDATE_BRANCH, { id: a.nodeId, sha: a.sha });
  } catch (error) {
    if (!/conflict/i.test(error.message)) {
      // nothing was pushed: the approval still holds, and the next run finds the PR again
      await api.graphql(ENABLE_AUTO_MERGE, { id: a.nodeId, sha: a.sha });
      throw error;
    }
    const reason = `PR #${a.pr} is behind \`main\` and cannot be rebased: ${error.message}`;
    const type = a.design ? 'handOver' : 'needsHuman';
    return execute(api, { type, issue: n, reason }, issues);
  }
  if (a.design) {
    // `agent-decide` finds the PR waiting and runs the Controller only
    await startDecider(api, n);
    return `#${n}: design PR #${a.pr} rebased, review again`;
  }
  for (const step of [
    { type: 'clearStage', issue: n },
    { type: 'setStage', issue: n, stage: 'review' },
    { type: 'trackStage', issue: n, stage: 'review' },
  ]) {
    await execute(api, step, issues);
  }
  return `#${n}: PR #${a.pr} rebased, review again`;
}

const PHASE_MARK = '<!-- pm-phase -->';

/** Comment the merged PRs of a finished Phase, once. The maintainer closes the Phase. */
async function listPhase(api, phase, issues) {
  const comments = await api.list(`/issues/${phase}/comments`);
  if (comments.some((c) => fromApp(c) && c.body.startsWith(PHASE_MARK)))
    return `#${phase}: list already posted`;
  const below = new Set([phase]);
  for (let grew = true; grew;) {
    grew = false;
    for (const i of issues) {
      if (i.parent !== null && below.has(i.parent) && !below.has(i.number)) {
        below.add(i.number);
        grew = true;
      }
    }
  }
  const tasks = issues.filter(
    (i) => i.type === 'Task' && below.has(i.number) && i.state === 'closed',
  );
  const lines = [];
  for (const t of tasks) {
    const found = await api.search(`repo:${api.repo} is:pr is:merged "#${t.number}" in:body`);
    for (const pr of found.items) lines.push(`- #${pr.number} ${pr.title} (Task #${t.number})`);
  }
  const body = [PHASE_MARK, 'All Features of this Phase are closed. Merged PRs:', ...lines].join(
    '\n',
  );
  await api.post(`/issues/${phase}/comments`, { body });
  return `#${phase}: phase list posted (${lines.length} PRs)`;
}

/**
 * The Coder's report of one fix or one full-suite run (06-Pipeline §4). Returns what to tell
 * the agent; at a limit it also stops the step with `needs-human`.
 */
export async function recordCount(api, issue, kind, test) {
  const { id, status } = await findStatus(api, issue);
  const st = status ?? emptyStatus();
  let message;
  let stop = null;
  if (kind === 'fix') {
    st.fixes[test] = (st.fixes[test] ?? 0) + 1;
    const n = st.fixes[test];
    message = `Fixes of ${test}: ${n} of 3`;
    if (n === 3) message += ' — limit reached: write the diagnosis (06-Pipeline §4)';
    if (n >= LIMITS.fixesAfterDiagnosis) stop = `${test} is still red after ${n} fixes`;
  } else if (kind === 'coverage') {
    st.coverageReturns = (st.coverageReturns ?? 0) + 1;
    const n = st.coverageReturns;
    message = `Coverage returns: ${n} of ${LIMITS.coverageReturns}`;
    if (n > LIMITS.coverageReturns) {
      stop = `coverage is still below the floor after ${LIMITS.coverageReturns} returns to \`tests\``;
    }
  } else {
    st.suiteRuns += 1;
    message = `Full suite runs: ${st.suiteRuns} of ${LIMITS.suiteRuns}`;
    if (st.suiteRuns >= LIMITS.suiteRuns) stop = `${st.suiteRuns} full-suite runs`;
  }
  await saveStatus(api, issue, id, st);
  if (stop) {
    const stage = toIssue(await api.get(`/issues/${issue}`)).stage;
    await execute(api, { type: 'needsHuman', issue, reason: stop }, [{ number: issue, stage }]);
    message += ` — STOP: ${stop}; needs-human is set`;
  }
  return { message, stop };
}
