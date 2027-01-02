// The real GitHub of the job `report`, over `makeApi`: what test-rig/03 §5 and §6 need of it. Only
// `fetch` is a stand-in: a small GitHub that answers the REST calls an implementation may choose.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { makeApi } from '../pm/github.mjs';
import { createReportGitHub, type ReportGitHub } from './report-github.ts';

const ROOT = '/repos/o/r';
/** What GitHub gives without `per_page`. */
const DEFAULT_PAGE = 30;

const shaOf = (n: number): string => n.toString(16).padStart(40, '0');

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

class FakeRest {
  readonly sent: Sent[] = [];
  /** As the API gives them; `state` and `labels` are filtered as GitHub does. */
  issues: readonly { readonly state: string; readonly labels: readonly { name: string }[] }[] = [];
  pulls: readonly { readonly state: string; readonly base: { readonly ref: string } }[] = [];
  /** `main`, the newest first. */
  commits: readonly string[] = [];
  /** Of every commit, the newest first. */
  statuses: readonly { readonly context: string; readonly state: string }[] = [];
  status = 200;

  get github(): ReportGitHub {
    return createReportGitHub(makeApi({ repo: 'o/r', token: 't', fetch: this.#fetch }));
  }

  readonly #fetch: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const path = decodeURIComponent(url.pathname);
    assert.ok(path.startsWith(ROOT), path);
    const text = typeof init?.body === 'string' ? init.body : '';
    const body: unknown = text === '' ? undefined : JSON.parse(text);
    this.sent.push({ method: request.method, path: path.slice(ROOT.length), body });
    if (this.status !== 200) {
      return Promise.resolve(new Response('no', { status: this.status }));
    }
    const answer = this.#answer(request.method, path.slice(ROOT.length), url.searchParams);
    return Promise.resolve(Response.json(answer));
  };

  #answer(method: string, path: string, query: URLSearchParams): unknown {
    if (method !== 'GET') return { number: 77, id: 1 };
    const page = <T>(all: readonly T[]): readonly T[] => {
      const size = Math.min(100, Number(query.get('per_page') ?? DEFAULT_PAGE));
      const from = (Number(query.get('page') ?? 1) - 1) * size;
      return all.slice(from, from + size);
    };
    const state = query.get('state') ?? 'open';
    const inState = (one: { readonly state: string }): boolean =>
      state === 'all' || one.state === state;

    if (path === '/issues') {
      const wanted = (query.get('labels') ?? '').split(',').filter((name) => name !== '');
      return page(
        this.issues
          .filter(inState)
          .filter(({ labels }) => wanted.every((name) => labels.some((l) => l.name === name))),
      );
    }
    if (path === '/pulls') {
      const base = query.get('base');
      return page(
        this.pulls.filter(inState).filter((pull) => base === null || pull.base.ref === base),
      );
    }
    if (path === '/commits') return page(this.#commitsFrom(query.get('sha')));
    const compared = /^\/compare\/([0-9a-f]+)\.\.\.([0-9a-f]+)$/.exec(path);
    if (compared !== null) {
      // newest first: a smaller position is newer
      const [base, head] = [compared[1], compared[2]].map((sha) => this.#at(sha));
      const behindBy = Math.max(0, (head ?? 0) - (base ?? 0));
      const aheadBy = Math.max(0, (base ?? 0) - (head ?? 0));
      const status = aheadBy > 0 ? 'ahead' : behindBy > 0 ? 'behind' : 'identical';
      return { status, ahead_by: aheadBy, behind_by: behindBy };
    }
    if (/^\/commits\/[0-9a-f]+\/statuses$/.test(path)) return page(this.statuses);
    if (/^\/commits\/[0-9a-f]+\/status$/.test(path)) {
      const newest = new Map([...this.statuses].reverse().map((one) => [one.context, one]));
      return { state: 'failure', statuses: page([...newest.values()]) };
    }
    throw new Error(`the fake has no answer for ${method} ${path}`);
  }

  #at(sha: string | undefined): number {
    const at = this.commits.indexOf(sha ?? '');
    assert.notEqual(at, -1, `no commit ${sha ?? ''}`);
    return at;
  }

  #commitsFrom(sha: string | null): { sha: string }[] {
    return this.commits.slice(this.#at(sha ?? undefined)).map((one) => ({ sha: one }));
  }
}

describe('what is read', () => {
  test('[test-rig/03 §5] issues with a label: open and closed, all pages, no pull request', async () => {
    const rest = new FakeRest();
    const issue = (number: number, fields: object = {}) => ({
      number,
      type: { name: 'Task' },
      state: number % 2 === 0 ? 'open' : 'closed',
      body: 'text',
      labels: [{ name: 'needs-rig' }],
      ...fields,
    });
    rest.issues = [
      issue(1000, { pull_request: { url: 'x' } }),
      issue(1001, { labels: [] }),
      ...Array.from({ length: 250 }, (_, i) => issue(i + 1)),
      issue(251, { type: null, body: null }),
    ];

    const found = await rest.github.issuesWith('needs-rig');

    assert.equal(found.length, 251);
    assert.deepEqual(found[0], { number: 1, type: 'Task', open: false, body: 'text' });
    assert.equal(found[1]?.open, true);
    assert.deepEqual(found.at(-1), { number: 251, type: null, open: false, body: '' });
  });

  test('[test-rig/03 §5] pull requests: only those merged into main, all pages', async () => {
    const rest = new FakeRest();
    const pull = (number: number, fields: object = {}) => ({
      number,
      state: 'closed',
      body: `Closes #${String(number)}`,
      base: { ref: 'main' },
      merged_at: '2027-01-01T00:00:00Z',
      merge_commit_sha: shaOf(number),
      ...fields,
    });
    rest.pulls = [
      pull(1000, { merged_at: null }),
      pull(1001, { base: { ref: 'other' } }),
      pull(1002, { state: 'open', merged_at: null }),
      ...Array.from({ length: 150 }, (_, i) => pull(i + 1)),
    ];

    const found = await rest.github.mergedPulls();

    assert.equal(found.length, 150);
    assert.deepEqual(found[0], { number: 1, body: 'Closes #1', mergeCommit: shaOf(1) });
  });

  test('[test-rig/03 §5] a commit contains itself and an older one, not a newer one', async () => {
    const rest = new FakeRest();
    rest.commits = [shaOf(3), shaOf(2), shaOf(1)];
    const { github } = rest;

    assert.equal(await github.contains(shaOf(2), shaOf(2)), true);
    assert.equal(await github.contains(shaOf(2), shaOf(1)), true);
    assert.equal(await github.contains(shaOf(2), shaOf(3)), false);
  });

  test('[test-rig/03 §6] the commits before one: the nearest first, over pages, no more than asked', async () => {
    const rest = new FakeRest();
    rest.commits = Array.from({ length: 250 }, (_, i) => shaOf(250 - i));

    const all: string[] = [];
    for await (const sha of rest.github.commitsBefore(shaOf(250))) all.push(sha);
    assert.deepEqual(all, rest.commits.slice(1));

    rest.sent.length = 0;
    for await (const sha of rest.github.commitsBefore(shaOf(250))) {
      assert.equal(sha, shaOf(249));
      break;
    }
    assert.equal(rest.sent.length, 1);
  });

  test('[test-rig/03 §6] the state of a context is the newest one, and null when there is none', async () => {
    const rest = new FakeRest();
    rest.statuses = [
      { context: 'ci', state: 'failure' },
      { context: 'rig', state: 'success' },
      { context: 'rig', state: 'failure' },
    ];

    assert.equal(await rest.github.stateOf(shaOf(1), 'rig'), 'success');
    assert.equal(await rest.github.stateOf(shaOf(1), 'other'), null);
  });
});

describe('what is written', () => {
  test('[test-rig/03 §6] a Bug has the type Bug and its label, no Dev process and no milestone', async () => {
    const rest = new FakeRest();

    const number = await rest.github.createBug({ title: 'T', body: 'B', labels: ['rig'] });

    assert.equal(number, 77);
    assert.deepEqual(rest.sent, [
      {
        method: 'POST',
        path: '/issues',
        body: { title: 'T', body: 'B', labels: ['rig'], type: 'Bug' },
      },
    ]);
  });

  test('[basics/08 §3] a status is set on the commit', async () => {
    const rest = new FakeRest();
    const status = { context: 'rig', state: 'success', description: 'full run green' } as const;

    await rest.github.setStatus(shaOf(1), status);

    assert.deepEqual(rest.sent, [{ method: 'POST', path: `/statuses/${shaOf(1)}`, body: status }]);
  });

  test('[test-rig/03 §5] a comment is added and a label removed', async () => {
    const rest = new FakeRest();

    await rest.github.comment(312, 'text');
    await rest.github.removeLabel(312, 'needs-rig');

    assert.deepEqual(rest.sent, [
      { method: 'POST', path: '/issues/312/comments', body: { body: 'text' } },
      { method: 'DELETE', path: '/issues/312/labels/needs-rig', body: undefined },
    ]);
  });

  test('[test-rig/03 §4] an answer that is no success rejects', async () => {
    const rest = new FakeRest();
    rest.status = 502;
    const { github } = rest;

    await assert.rejects(github.comment(312, 'text'), /502/);
    await assert.rejects(github.issuesWith('needs-rig'), /502/);
  });
});
