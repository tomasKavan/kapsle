import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FIELD,
  countFromHistory,
  execute,
  loadSnapshot,
  makeApi,
  recordCount,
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
  api.list = async () => [{ body: '<!-- pm-phase -->\nold' }];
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

test('countFromHistory: rejections, and the commits after the first red run', () => {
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
  assert.deepEqual(countFromHistory({ reviews, commits, runs }), { rejections: 2, ciFixPushes: 1 });
  assert.deepEqual(countFromHistory({ reviews: [], commits, runs: [] }), {
    rejections: 0,
    ciFixPushes: 0,
  });
  // the red commit is gone after a force-push: count by date
  const gone = [{ ...runs[1], head_sha: 'zzz' }];
  assert.equal(countFromHistory({ reviews: [], commits, runs: gone }).ciFixPushes, 1);
});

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
        if (p.endsWith('/comments')) comments.push({ id: comments.length + 1, body: b.body });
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
    /Stage: build since .*\nBaseline: rejections 0, CI fix pushes 0\nFull suite runs: 0 of 10/,
  );
});

test('trackStage takes the CI fix pushes as baseline and keeps the one of rejections', async () => {
  const { api, comments } = memoryApi({});
  const commit = (sha, date) => ({ sha, commit: { committer: { date } } });
  // #102: the red run of `interface`, then the commits of `tests` and `build`
  const history = {
    '/pulls?state=open': [{ number: 9, body: 'Closes #4', head: { ref: 'feat/4-x' } }],
    '/pulls/9/reviews': [{ state: 'CHANGES_REQUESTED' }],
    '/pulls/9/commits': [
      commit('a', '2026-12-22T13:00:00Z'),
      commit('b', '2026-12-22T13:04:00Z'),
      commit('c', '2026-12-22T13:09:00Z'),
    ],
  };
  const list = api.list;
  api.list = async (p) => history[p] ?? list(p);
  api.get = async () => ({
    workflow_runs: [
      { name: 'pr', head_sha: 'a', conclusion: 'failure', created_at: '2026-12-22T13:01:00Z' },
    ],
  });

  await execute(api, { type: 'trackStage', issue: 4, stage: 'freeze' }, []);
  assert.match(comments[0].body, /\nBaseline: rejections 0, CI fix pushes 2\n/);
});
