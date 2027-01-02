import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FIELD,
  approvedHead,
  countFromHistory,
  decideJob,
  designPrNumber,
  endStage,
  execute,
  findStatus,
  loadChain,
  loadSnapshot,
  makeApi,
  recordCount,
  recordVerdict,
  settle,
  toIssue,
} from './github.mjs';

const field = (name, option) => ({
  issue_field_name: name,
  single_select_option: { name: option },
});

test('toIssue reads type, parent, labels and the two fields', () => {
  const raw = {
    number: 7,
    type: { name: 'Task' },
    state: 'open',
    state_reason: null,
    parent_issue_url: 'https://api.github.com/repos/o/r/issues/3',
    labels: [{ name: 'needs-spec' }, 'area/ui'],
    issue_field_values: [field('Dev process', 'Released for agents'), field('Stage', 'build')],
  };
  assert.deepEqual(toIssue(raw, [5]), {
    number: 7,
    type: 'Task',
    state: 'open',
    stateReason: null,
    parent: 3,
    blockedBy: [5],
    labels: ['needs-spec', 'area/ui'],
    devProcess: 'Released for agents',
    stage: 'build',
  });
  const bare = toIssue({ number: 1, state: 'closed', state_reason: 'completed', labels: [] });
  assert.equal(bare.type, null);
  assert.equal(bare.devProcess, null);
  assert.equal(bare.parent, null);
});

function recorder() {
  const calls = [];
  const api = {
    repo: 'o/r',
    post: async (p, b) => calls.push(['POST', p, b]),
    patch: async (p, b) => calls.push(['PATCH', p, b]),
    del: async (p) => calls.push(['DELETE', p]),
    list: async () => [],
  };
  return { api, calls };
}

test('actions become the REST calls of 07-CI §5.2 and 05-Planning', async () => {
  const { api, calls } = recorder();
  const issues = [{ number: 4, stage: 'build' }];
  for (const a of [
    { type: 'setStage', issue: 4, stage: 'scout' },
    { type: 'clearStage', issue: 4 },
    { type: 'startPlanner', issue: 4 },
    { type: 'removeLabel', issue: 4, label: 'needs-spec' },
    { type: 'closeCompleted', issue: 4 },
    { type: 'needsHuman', issue: 4, reason: 'blocked by #2' },
  ]) {
    await execute(api, a, issues);
  }
  assert.deepEqual(calls, [
    [
      'POST',
      '/issues/4/issue-field-values',
      { issue_field_values: [{ field_id: FIELD.stage, value: 'scout' }] },
    ],
    ['DELETE', `/issues/4/issue-field-values/${FIELD.stage}`],
    ['POST', '/issues/4/labels', { labels: ['planning'] }],
    ['DELETE', '/issues/4/labels/needs-spec'],
    ['PATCH', '/issues/4', { state: 'closed', state_reason: 'completed' }],
    ['POST', '/issues/4/labels', { labels: ['needs-human'] }],
    [
      'POST',
      '/issues/4/comments',
      { body: '**Needs human** — step #4, stage build\n**Stuck on:** blocked by #2' },
    ],
  ]);
});

test('the Phase list is posted once and names the merged PRs', async () => {
  const { api, calls } = recorder();
  api.search = async () => ({ items: [{ number: 60, title: 'feat(ui): x' }] });
  const issues = [
    { number: 1, type: 'Phase', parent: null, state: 'open' },
    { number: 2, type: 'Feature', parent: 1, state: 'closed' },
    { number: 3, type: 'Task', parent: 2, state: 'closed' },
  ];
  await execute(api, { type: 'listPhase', issue: 1 }, issues);
  assert.match(calls[0][2].body, /^<!-- pm-phase -->\n.*\n- #60 feat\(ui\): x \(Task #3\)$/s);
  api.list = async () => [{ user: app, body: '<!-- pm-phase -->\nold' }];
  assert.match(await execute(api, { type: 'listPhase', issue: 1 }, issues), /already posted/);
  assert.equal(calls.length, 1);
});

test('loadSnapshot asks for blockers of every issue that has any, closed ones too', async () => {
  const raws = [
    {
      number: 1,
      state: 'open',
      labels: [],
      issue_dependencies_summary: { blocked_by: 0, total_blocked_by: 1 },
    },
    {
      number: 2,
      state: 'open',
      labels: [],
      issue_dependencies_summary: { blocked_by: 0, total_blocked_by: 0 },
    },
    { number: 3, state: 'closed', labels: [], pull_request: {} },
  ];
  const asked = [];
  const api = {
    list: async (path) => {
      asked.push(path);
      return path === '/issues?state=all' ? raws : [{ number: 9 }];
    },
  };
  const issues = await loadSnapshot(api);
  assert.deepEqual(
    issues.map((i) => [i.number, i.blockedBy]),
    [
      [1, [9]],
      [2, []],
    ],
  );
  assert.deepEqual(asked, ['/issues?state=all', '/issues/1/dependencies/blocked_by']);
});

test('the API client sends the version header and pages through results', async () => {
  const seen = [];
  const pages = [Array.from({ length: 100 }, (_, i) => ({ number: i })), [{ number: 100 }]];
  const fakeFetch = async (url, init) => {
    seen.push([url, init.headers['x-github-api-version']]);
    return { ok: true, status: 200, json: async () => pages.shift() };
  };
  const api = makeApi({ repo: 'o/r', token: 't', fetch: fakeFetch });
  assert.equal((await api.list('/issues?state=all')).length, 101);
  assert.equal(seen[1][0], 'https://api.github.com/repos/o/r/issues?state=all&per_page=100&page=2');
  assert.equal(seen[0][1], '2026-03-10');
});

test('countFromHistory: rejections, and the commits after the first red run of the stage', () => {
  const commit = (sha, date) => ({ sha, commit: { committer: { date } } });
  const commits = [
    commit('a', '2026-12-21T10:00:00Z'),
    commit('b', '2026-12-21T11:00:00Z'),
    commit('c', '2026-12-21T12:00:00Z'),
  ];
  const runs = [
    { name: 'pr', head_sha: 'a', conclusion: 'success', created_at: '2026-12-21T10:05:00Z' },
    { name: 'pr', head_sha: 'b', conclusion: 'failure', created_at: '2026-12-21T11:05:00Z' },
    { name: 'pr', head_sha: 'c', conclusion: 'failure', created_at: '2026-12-21T12:05:00Z' },
    { name: 'other', head_sha: 'a', conclusion: 'failure', created_at: '2026-12-21T09:00:00Z' },
  ];
  const reviews = [
    { state: 'CHANGES_REQUESTED' },
    { state: 'APPROVED' },
    { state: 'CHANGES_REQUESTED' },
  ];
  const count = (stage, since, r = runs) =>
    countFromHistory({ reviews: [], commits, runs: r, stage, since }).ciFixPushes;

  const all = { reviews, commits, runs, stage: 'freeze', since: '2026-12-21T11:00:00.500Z' };
  assert.deepEqual(countFromHistory(all), { rejections: 2, ciFixPushes: 1 });
  // the red runs of earlier stages do not count: `docs` pushes its normal commit
  assert.equal(count('docs', '2026-12-21T12:30:00Z'), 0);
  // until `freeze` the PR is red by design
  for (const stage of ['interface', 'tests', 'build']) {
    assert.equal(count(stage, '2026-12-21T10:00:00Z'), 0, stage);
  }
  // the red commit is gone after a force-push: count by date
  assert.equal(count('review', '2026-12-21T11:00:00Z', [{ ...runs[1], head_sha: 'zzz' }]), 1);
});

const app = { login: 'kapsle-agent[bot]' };

function memoryApi(issueRaw) {
  const comments = [];
  const calls = [];
  return {
    comments,
    calls,
    api: {
      repo: 'o/r',
      list: async (p) => (p.endsWith('/comments') ? comments : []),
      get: async () => issueRaw,
      post: async (p, b) => {
        calls.push(['POST', p, b]);
        if (p.endsWith('/comments'))
          comments.push({ id: comments.length + 1, user: app, body: b.body });
      },
      patch: async (p, b) => {
        calls.push(['PATCH', p]);
        comments[0].body = b.body;
      },
    },
  };
}

test('count fix: 3 fixes ask for a diagnosis, 6 stop the step', async () => {
  const { api, comments, calls } = memoryApi({
    number: 4,
    state: 'open',
    labels: [],
    issue_field_values: [field('Stage', 'build')],
  });
  const results = [];
  for (let i = 0; i < 6; i++) results.push(await recordCount(api, 4, 'fix', '[33 §7]'));
  assert.equal(results[0].message, 'Fixes of [33 §7]: 1 of 3');
  assert.match(results[2].message, /write the diagnosis/);
  assert.equal(results[2].stop, null);
  assert.match(results[5].message, /STOP/);
  assert.match(comments[0].body, /Fixes of \[33 §7\]: 6 of 3/);
  assert.ok(calls.some((c) => c[1] === '/issues/4/labels' && c[2].labels[0] === 'needs-human'));
});

test('count suite: the 10th run stops the step', async () => {
  const { api } = memoryApi({ number: 4, state: 'open', labels: [], issue_field_values: [] });
  let last;
  for (let i = 0; i < 10; i++) last = await recordCount(api, 4, 'suite');
  assert.equal(last.stop, '10 full-suite runs');
});

test('trackStage starts the clock; resetCounters writes the baseline and keeps the stage', async () => {
  const { api, comments } = memoryApi({});
  await execute(api, { type: 'trackStage', issue: 4, stage: 'build' }, []);
  assert.match(comments[0].body, /^<!-- pm-status -->\nStage: build since 20/);
  await recordCount(api, 4, 'suite');
  await execute(api, { type: 'resetCounters', issue: 4 }, []);
  assert.match(
    comments[0].body,
    /Stage: build since .*\nBaseline: rejections 0\nFull suite runs: 0 of 10/,
  );
});

const raw = (number, state, parent, blockers = 0) => ({
  number,
  state,
  labels: [],
  parent_issue_url: parent ? `https://api.github.com/repos/o/r/issues/${parent}` : null,
  issue_dependencies_summary: { total_blocked_by: blockers },
});

test('loadChain reads only the issue and its parents', async () => {
  const issues = { 3: raw(3, 'open', 2), 2: raw(2, 'open', 1), 1: raw(1, 'open') };
  const calls = [];
  const api = { get: async (p) => (calls.push(p), issues[p.split('/').at(-1)]) };
  const chain = await loadChain(api, 3);
  assert.deepEqual(
    chain.map((i) => i.number),
    [3, 2, 1],
  );
  assert.deepEqual(calls, ['/issues/3', '/issues/2', '/issues/1']);
});

test('loadSnapshot asks for blockers only of open issues and their parents', async () => {
  const raws = [
    raw(1, 'closed', null, 1),
    raw(2, 'open', 1, 1),
    raw(3, 'closed', 1, 1),
    raw(4, 'closed', null, 1),
  ];
  const asked = [];
  const api = {
    list: async (p) => {
      if (p.startsWith('/issues?')) return raws;
      asked.push(p);
      return [{ number: 9 }];
    },
  };
  await loadSnapshot(api);
  assert.deepEqual(asked, [
    '/issues/1/dependencies/blocked_by',
    '/issues/2/dependencies/blocked_by',
  ]);
});

const rebaseAction = { type: 'rebase', issue: 4, pr: 9, nodeId: 'n', sha: 's' };

const mutation = (query) => /(\w+PullRequest\w+)\(/.exec(query)[1];

test('rebase turns auto-merge off, updates the branch and starts the review again', async () => {
  const { api, calls } = recorder();
  api.graphql = async (query, v) => calls.push([mutation(query), v]);
  await execute(api, rebaseAction, []);
  assert.deepEqual(calls[0], ['disablePullRequestAutoMerge', { id: 'n' }]);
  assert.deepEqual(calls[1], ['updatePullRequestBranch', { id: 'n', sha: 's' }]);
  assert.equal(calls[2][0], 'DELETE');
  assert.deepEqual(calls[3][2], {
    issue_field_values: [{ field_id: FIELD.stage, value: 'review' }],
  });
});

test('a rebase that conflicts stops the step', async () => {
  const { api, calls } = recorder();
  api.graphql = async (query) => {
    if (mutation(query) === 'updatePullRequestBranch') {
      throw new Error('merge conflict between base and head');
    }
  };
  await execute(api, rebaseAction, [{ number: 4, stage: 'review' }]);
  assert.deepEqual(calls[0], ['POST', '/issues/4/labels', { labels: ['needs-human'] }]);
});

test('a rebase that fails otherwise turns auto-merge on again', async () => {
  const { api } = recorder();
  const asked = [];
  api.graphql = async (query) => {
    asked.push(mutation(query));
    if (mutation(query) === 'updatePullRequestBranch') throw new Error('502 Bad Gateway');
  };
  await assert.rejects(execute(api, rebaseAction, []), /502/);
  assert.deepEqual(asked, [
    'disablePullRequestAutoMerge',
    'updatePullRequestBranch',
    'enablePullRequestAutoMerge',
  ]);
});

test('a third return for coverage stops the step', async () => {
  let body = null;
  const { api, calls } = recorder();
  api.list = async () => (body ? [{ id: 1, user: app, body }] : []);
  api.post = async (p, b) => {
    calls.push(['POST', p, b]);
    if (p.endsWith('/comments')) body ??= b.body;
  };
  api.patch = async (_p, b) => {
    body = b.body;
  };
  api.get = async () => ({ number: 4, state: 'open', labels: [] });
  assert.equal((await recordCount(api, 4, 'coverage')).stop, null);
  assert.equal((await recordCount(api, 4, 'coverage')).stop, null);
  assert.match((await recordCount(api, 4, 'coverage')).stop, /coverage is still below/);
  assert.ok(calls.some(([, p]) => p === '/issues/4/labels'));
});

test('a status or phase comment of a stranger is ignored', async () => {
  const stranger = { login: 'stranger' };
  const { api, comments } = memoryApi({});
  const forged = '<!-- pm-status -->\nStage: build since 2000-01-01T00:00:00Z';
  comments.push({ id: 1, user: stranger, body: forged });
  assert.deepEqual(await findStatus(api, 4), { id: null, status: null });

  const phase = recorder();
  phase.api.list = async () => [{ user: stranger, body: '<!-- pm-phase -->\nfake' }];
  phase.api.search = async () => ({ items: [] });
  await execute(phase.api, { type: 'listPhase', issue: 1 }, []);
  assert.equal(phase.calls.length, 1);
});

test('a PR from a fork is never the PR of a Task', async () => {
  const pull = (number, repo) => ({
    number,
    body: 'Closes #4',
    head: { ref: 'b', sha: 's', repo: repo && { full_name: repo } },
  });
  const asked = [];
  const { api } = memoryApi({});
  api.list = async (p) => {
    asked.push(p);
    if (p.startsWith('/pulls?')) return [pull(7, 'x/r'), pull(8, null), pull(9, 'O/R')];
    return [];
  };
  api.get = async () => ({ workflow_runs: [] });
  await execute(api, { type: 'resetCounters', issue: 4 }, []);
  assert.deepEqual(
    asked.filter((p) => p.startsWith('/pulls/')),
    ['/pulls/9/reviews', '/pulls/9/commits'],
  );
});

// The Decider (06-Pipeline §8)

/** One issue with its comments, PRs and reviews in memory. */
function world({
  type = 'Task',
  labels = [],
  stage = 'build',
  pulls = [],
  reviews = [],
  blockers = [],
}) {
  const issue = {
    number: 4,
    type: { name: type },
    state: 'open',
    labels: [...labels],
    issue_field_values: [
      field('Dev process', 'Released for agents'),
      ...(stage ? [field('Stage', stage)] : []),
    ],
  };
  const parent = {
    number: 1,
    type: { name: 'Feature' },
    state: 'open',
    labels: [],
    issue_field_values: [field('Dev process', 'Released for agents')],
  };
  issue.parent_issue_url = 'https://api.github.com/repos/o/r/issues/1';
  const comments = [];
  const log = [];
  const api = {
    repo: 'o/r',
    get: async (p) => (p === '/issues/1' ? parent : issue),
    list: async (p) => {
      if (p.startsWith('/pulls?')) return pulls;
      if (p.endsWith('/reviews')) return reviews;
      if (p.endsWith('/comments')) return comments;
      return blockers;
    },
    post: async (p, b) => {
      if (p.endsWith('/comments'))
        return comments.push({ id: comments.length + 1, user: app, body: b.body });
      if (p.endsWith('/labels')) issue.labels.push(...b.labels);
      log.push(`+ ${p.endsWith('/labels') ? b.labels[0] : p}`);
    },
    patch: async (_p, b) => {
      comments[0].body = b.body;
    },
    del: async (p) => {
      const name = p.split('/').at(-1);
      issue.labels = issue.labels.filter((l) => l !== name);
      log.push(p.includes('issue-field-values') ? '- stage' : `- ${name}`);
    },
  };
  return { api, issue, comments, log };
}

const designPull = (o = {}) => ({
  number: 30,
  body: '## What\nx. Closes #4',
  head: { sha: 'abc', repo: { full_name: 'o/r' } },
  ...o,
});
const controller = { login: 'kapsle-controller[bot]' };
const rejected = { state: 'CHANGES_REQUESTED', commit_id: 'abc', user: controller };
const stuck = { labels: ['needs-human', 'deciding'] };

test('[06 §8.5] in trial mode no verdict is applied: the issue goes to the maintainer', async () => {
  const { api, log } = world(stuck);
  const r = await recordVerdict(api, 4, 'answer', 'advise');
  assert.match(r.message, /trial mode/);
  assert.deepEqual(log, ['+ for-maintainer', '- deciding']);
});

test('[06 §8.2] a Task gets one answer; needs-human is removed last', async () => {
  const { api, issue, comments, log } = world(stuck);
  assert.equal((await recordVerdict(api, 4, 'answer', 'decide')).stop, false);
  assert.deepEqual(log, ['- deciding', '- needs-human']);
  assert.match(comments[0].body, /Decided: 1 of 1/);
  issue.labels = ['needs-human', 'deciding'];
  log.length = 0;
  for (const verdict of ['answer', 'retry']) {
    assert.match((await recordVerdict(api, 4, verdict, 'decide')).message, /only verdict/);
  }
  assert.deepEqual(log, []);
  assert.equal((await recordVerdict(api, 4, 'human', 'decide')).stop, false);
});

test('[06 §8.2] spec needs the Design issue; it clears the Stage first', async () => {
  const without = world(stuck);
  assert.equal((await recordVerdict(without.api, 4, 'spec', 'decide')).stop, true);
  assert.deepEqual(without.log, []);
  const { api, log } = world({ ...stuck, blockers: [{ type: { name: 'Design' }, state: 'open' }] });
  await recordVerdict(api, 4, 'spec', 'decide');
  assert.deepEqual(log, ['- stage', '+ needs-spec', '- deciding', '- needs-human']);
});

test('[06 §8.2] resetCounters keeps the answer a Task had', async () => {
  const { api, comments } = world(stuck);
  await recordVerdict(api, 4, 'retry', 'decide');
  await execute(api, { type: 'resetCounters', issue: 4 }, []);
  assert.match(comments[0].body, /Decided: 1 of 1/);
});

test('[06 §8.1] the Decider starts with a clock, then the label', async () => {
  const { api, comments, log } = world({ type: 'Design', stage: null });
  await execute(api, { type: 'startDecider', issue: 4 }, []);
  assert.match(comments[0].body, /Deciding since: 20/);
  assert.deepEqual(log, ['+ deciding']);
});

test('[06 §8.3] a hand-over mentions the maintainer and restarts the rejection count', async () => {
  const { api, issue, comments } = world({
    type: 'Design',
    labels: ['deciding'],
    pulls: [designPull()],
    reviews: [rejected, rejected],
  });
  await execute(api, { type: 'handOver', issue: 4, reason: 'why' }, [toIssue(issue)]);
  assert.match(comments[0].body, /Baseline: rejections 2/);
  assert.equal(comments[1].body, '**Needs human** — #4\n**Stuck on:** why\n@o');
  assert.deepEqual(issue.labels, ['for-maintainer']);
});

test('[06 §8.4] a PR from a fork is never the design PR', async () => {
  const fork = designPull({ head: { sha: 'abc', repo: { full_name: 'x/r' } } });
  const gone = designPull({ head: { sha: 'abc', repo: null } });
  const { api } = world({ type: 'Design', pulls: [fork, gone] });
  assert.equal(await designPrNumber(api, 4), null);
});

test('[06 §8.4] the job: a PR waiting for review needs the Controller only', async () => {
  const at = (o) => world({ type: 'Design', labels: ['deciding'], stage: null, ...o }).api;
  assert.deepEqual(await decideJob(at({}), 4, 'decide'), { decide: true, review: true });
  const waiting = at({ pulls: [designPull()] });
  assert.deepEqual(await decideJob(waiting, 4, 'decide'), { decide: false, review: true });
  const again = at({ pulls: [designPull()], reviews: [rejected] });
  assert.deepEqual(await decideJob(again, 4, 'decide'), { decide: true, review: true });
  assert.deepEqual(await decideJob(at({}), 4, 'advise'), { decide: true, review: false });
  await assert.rejects(decideJob(at({ labels: [] }), 4, 'decide'), /no label deciding/);
});

test('[06 §1.1] only an approval of the current head merges a PR', async () => {
  const review = (state, commit_id = 'abc', user = controller) => ({ state, commit_id, user });
  const head = (...reviews) =>
    approvedHead(
      { repo: 'o/r', get: async () => ({ head: { sha: 'abc' } }), list: async () => reviews },
      30,
    );
  assert.equal(await head(review('APPROVED')), 'abc');
  assert.equal(await head(review('CHANGES_REQUESTED', 'old'), review('APPROVED')), 'abc');
  assert.equal(await head(review('APPROVED'), review('COMMENTED')), 'abc');
  assert.equal(await head(), null);
  assert.equal(await head(review('APPROVED', 'old')), null);
  assert.equal(await head(review('APPROVED'), review('CHANGES_REQUESTED')), null);
  assert.equal(await head(review('DISMISSED')), null);
  assert.equal(await head(review('APPROVED', 'abc', { login: 'stranger' })), null);
});

test('[06 §8] settle hands over what the agents left without a result', async () => {
  const over = async (o) => {
    const { api, issue } = world(o);
    await settle(api, 4);
    return issue.labels.includes('for-maintainer');
  };
  assert.equal(await over(stuck), true, 'no verdict');
  assert.equal(await over({ labels: [] }), false, 'answered');
  const d = { type: 'Design', labels: [] };
  assert.equal(await over(d), true, 'no PR');
  assert.equal(await over({ ...d, pulls: [designPull()] }), true, 'no review');
  assert.equal(await over({ ...d, pulls: [designPull()], reviews: [rejected] }), false);
});

test('[06 §8.1] the snapshot reads the PR of a released Design', async () => {
  const raws = [
    {
      ...raw(1, 'open'),
      type: { name: 'Feature' },
      issue_field_values: [field('Dev process', 'Released for agents')],
    },
    {
      ...raw(4, 'open', 1),
      type: { name: 'Design' },
      issue_field_values: [field('Dev process', 'Released for agents')],
    },
  ];
  const pull = designPull({ auto_merge: {}, base: { ref: 'main' }, node_id: 'n' });
  const api = {
    repo: 'o/r',
    list: async (p) => {
      if (p.startsWith('/issues?')) return raws;
      if (p.startsWith('/pulls?')) return [pull];
      if (p.endsWith('/reviews'))
        return [rejected, { state: 'COMMENTED', commit_id: 'abc', user: controller }];
      return [];
    },
    get: async (p) =>
      p.startsWith('/compare/')
        ? { behind_by: 1 }
        : {
            workflow_runs: [
              {
                name: 'pr',
                conclusion: 'failure',
                created_at: '1',
                head_repository: { full_name: 'o/r' },
              },
            ],
          },
  };
  const [, d] = await loadSnapshot(api);
  assert.deepEqual(d.pr, {
    number: 30,
    nodeId: 'n',
    sha: 'abc',
    approved: true,
    behind: true,
    rejected: true,
    rejections: 1,
    ciFailed: true,
  });
});

test('a review of a stranger counts for nothing; the maintainer and the Controller do', async () => {
  const by = (login) => ({ state: 'CHANGES_REQUESTED', commit_id: 'abc', user: { login } });
  const at = (reviews) =>
    world({ type: 'Design', labels: ['deciding'], pulls: [designPull()], reviews }).api;
  assert.equal((await decideJob(at([by('stranger')]), 4, 'decide')).decide, false);
  assert.equal((await decideJob(at([by('o')]), 4, 'decide')).decide, true);
  assert.equal((await decideJob(at([by('kapsle-controller[bot]')]), 4, 'decide')).decide, true);
});

test('a CI run of a fork branch is not counted', async () => {
  const commit = (sha, date) => ({ sha, commit: { committer: { date } } });
  const run = (repo) => ({
    name: 'pr',
    head_sha: 'zzz',
    conclusion: 'failure',
    created_at: '2000-01-01T00:00:00Z',
    head_repository: { full_name: repo },
  });
  const counted = async (repo) => {
    const { api, comments } = world({ stage: 'freeze', pulls: [designPull()] });
    api.list = async (p) => {
      if (p.startsWith('/pulls?'))
        return [designPull({ head: { ref: 'b', repo: { full_name: 'o/r' } } })];
      if (p.endsWith('/commits')) return [commit('a', '2001-01-01T00:00:00Z')];
      return p.endsWith('/comments') ? comments : [];
    };
    api.get = async () => ({ workflow_runs: [run(repo)] });
    comments.push({
      id: 1,
      user: app,
      body: '<!-- pm-status -->\nStage: freeze since 1999-01-01T00:00:00Z',
    });
    const raws = [
      { ...raw(4, 'open'), type: { name: 'Task' }, issue_field_values: [field('Stage', 'freeze')] },
    ];
    const list = api.list;
    api.list = async (p) => (p.startsWith('/issues?') ? raws : list(p));
    return (await loadSnapshot(api))[0].counters.ciFixPushes;
  };
  assert.equal(await counted('x/r'), 0);
  assert.equal(await counted('o/r'), 1);
});

test('a step that starts at scout again does not take the clock of the earlier start', async () => {
  // needs-spec cleared `Stage` and left the clock running
  const stale = '<!-- pm-status -->\nStage: scout since 2026-12-24T13:32:00Z\nDecided: 1 of 1';
  const saved = [];
  const api = {
    repo: 'o/r',
    list: async () => [{ id: 7, user: app, body: stale }],
    post: async () => ({}),
    patch: async (path, body) => saved.push(body.body),
  };
  await execute(api, { type: 'setStage', issue: 4, stage: 'scout' }, []);
  assert.equal(saved.length, 1);
  assert.match(saved[0], /Stage: none since none/);
  assert.match(saved[0], /Decided: 1 of 1/, 'the counters stay');

  await execute(api, { type: 'setStage', issue: 4, stage: 'build' }, []);
  assert.equal(saved.length, 1, 'a later stage keeps the clock to its trackStage');
});

const SET_STAGE = '+ /issues/4/issue-field-values';

test('[06 §4] a stage that ended without a next one starts again, once', async () => {
  const { api, comments, log } = world({ stage: 'build' });
  assert.match(await endStage(api, 4, 'build'), /started again/);
  assert.deepEqual(log, ['- stage', SET_STAGE]);
  assert.match(comments[0].body, /Stage: build since 20/);
  assert.match(comments[0].body, /Ended early: build/);
  log.length = 0;
  assert.match(await endStage(api, 4, 'build'), /needs-human/);
  assert.deepEqual(log, ['+ needs-human']);
  assert.match(comments[1].body, /build ended twice without a next stage/);
});

test('[06 §4] a stage that moved on is left alone, and a later early end counts from zero', async () => {
  const { api, issue, comments, log } = world({ stage: 'build' });
  await endStage(api, 4, 'build');
  log.length = 0;
  issue.issue_field_values[1] = field('Stage', 'freeze');
  await endStage(api, 4, 'build');
  assert.deepEqual(log, []);
  assert.doesNotMatch(comments[0].body, /Ended early/);
  assert.match(await endStage(api, 4, 'freeze'), /started again/);
});

test('[06 §4] a step that was stopped or closed is not started again', async () => {
  for (const label of ['needs-human', 'needs-spec', 'needs-planning']) {
    const { api, log } = world({ labels: [label] });
    await endStage(api, 4, 'build');
    assert.deepEqual(log, [], label);
  }
  const { api, issue, log } = world({});
  issue.state = 'closed';
  await endStage(api, 4, 'build');
  assert.deepEqual(log, []);
});

test('[06 §4] a restart after needs-human gives the stage its second start again', async () => {
  const { api, comments } = world({});
  await endStage(api, 4, 'build');
  await execute(api, { type: 'resetCounters', issue: 4 }, []);
  assert.doesNotMatch(comments[0].body, /Ended early/);
});
