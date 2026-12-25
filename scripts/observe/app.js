// Reads GitHub from the browser and draws the model. Every text from GitHub goes in as text,
// never as HTML.
/* global document, localStorage, fetch, setTimeout, clearTimeout */

import { COLUMNS, WORKFLOWS, buildModel, needsBlockers, needsComments } from './model.mjs';

const REPO = 'tomasKavan/kapsle';
const API = `https://api.github.com/repos/${REPO}`;

const store = {
  get(key) {
    try {
      return JSON.parse(localStorage.getItem(`observe:${key}`));
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`observe:${key}`, JSON.stringify(value));
    } catch {
      /* private window or full storage: work without the cache */
    }
  },
};
let token = store.get('token') ?? '';
let left = null;
let timer = null;
let loading = false;

async function get(path) {
  const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2026-03-10' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { headers, cache: 'no-cache' });
  left = res.headers.get('x-ratelimit-remaining') ?? left;
  if (res.ok) return res.json();
  if (res.status === 401) throw new Error('GitHub rejected the token.');
  if (left === '0') {
    const reset = new Date(Number(res.headers.get('x-ratelimit-reset')) * 1000);
    throw new Error(`Rate limit used up. It resets at ${reset.toLocaleTimeString()}.`);
  }
  throw new Error(`GitHub answered ${res.status} for ${path}`);
}

async function all(path) {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const items = await get(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    out.push(...items);
    if (items.length < 100) break;
  }
  return out;
}

/** One request per issue is costly: keep the answer until the issue changes or it grows old. */
async function cached(path, version, minutes) {
  const hit = store.get(path);
  if (hit && hit.version === version && Date.now() - hit.at < minutes * 60_000) return hit.data;
  const data = await all(path);
  store.set(path, { version, at: Date.now(), data });
  return data;
}

async function load() {
  const runsOf = async (name) =>
    (await get(`/actions/workflows/${name}.yml/runs?per_page=50`)).workflow_runs;
  const [raws, pulls, prRuns, ...agent] = await Promise.all([
    all('/issues?state=all'),
    all('/pulls?state=open'),
    runsOf('pr'),
    ...WORKFLOWS.map(runsOf),
  ]);
  const blockedBy = new Map();
  const comments = new Map();
  await Promise.all([
    ...raws.filter(needsBlockers).map(async (r) => {
      const version = `${r.updated_at}:${r.issue_dependencies_summary.blocked_by}`;
      const list = await cached(`/issues/${r.number}/dependencies/blocked_by`, version, 30);
      blockedBy.set(
        r.number,
        list.map((b) => b.number),
      );
    }),
    ...raws.filter(needsComments).map(async (r) => {
      const version = `${r.updated_at}:${r.comments}`;
      const minutes = token ? 1 : 10;
      comments.set(r.number, await cached(`/issues/${r.number}/comments`, version, minutes));
    }),
  ]);
  return buildModel({ raws, blockedBy, comments, pulls, runs: agent.flat(), prRuns });
}

// ---- drawing ----

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value !== null && value !== undefined) el.setAttribute(key, value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const link = (url, text, cls) =>
  url?.startsWith('https://github.com/')
    ? h('a', { href: url, class: cls, target: '_blank', rel: 'noopener' }, text)
    : h('span', { class: cls }, text);

const issueLink = (number) =>
  link(`https://github.com/${REPO}/issues/${number}`, `#${number}`, 'num');

function span(from, to) {
  if (!from) return '';
  const min = Math.max(0, Math.round((new Date(to ?? Date.now()) - new Date(from)) / 60_000));
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return `${Math.floor(min / 60)} h ${min % 60} min`;
  return `${Math.floor(min / 1440)} d`;
}

const chip = (text, tone) => h('span', { class: `chip ${tone ?? ''}` }, text);
const TONE = { success: 'ok', failure: 'bad', timed_out: 'bad', cancelled: '', running: 'run' };
const prChip = (pr) =>
  pr &&
  h(
    'span',
    null,
    link(pr.url, `PR #${pr.number}${pr.draft ? ' (draft)' : ''}`),
    pr.ci && chip(`CI ${pr.ci}`, TONE[pr.ci]),
  );

function waitingCard(w) {
  const { issue, kind } = w;
  const label = { design: 'Design open', phase: 'Phase finished' }[kind] ?? kind;
  return h(
    'article',
    { class: `card ${kind === 'needs-human' || kind === 'for-maintainer' ? 'alert' : ''}` },
    h(
      'header',
      null,
      chip(label, kind === 'needs-human' || kind === 'for-maintainer' ? 'bad' : 'warn'),
      issueLink(issue.number),
      w.stage && chip(w.stage),
    ),
    h('h3', null, link(issue.url, issue.title)),
    issue.notes.stuckOn && h('p', null, h('b', null, 'Stuck on: '), issue.notes.stuckOn),
    issue.notes.recommendation &&
      h('p', null, h('b', null, 'Recommendation: '), issue.notes.recommendation),
    w.blocks &&
      h(
        'p',
        null,
        'Blocks ',
        w.blocks.map((b) => [issueLink(b.number), ' ']),
      ),
    prChip(w.pr),
  );
}

function taskCard(t) {
  return h(
    'article',
    { class: `card ${t.stuck ? 'alert' : ''}` },
    h('header', null, issueLink(t.number), t.since && h('span', { class: 'dim' }, span(t.since))),
    h('h3', null, link(t.url, t.title)),
    t.feature && h('p', { class: 'dim' }, t.feature.title),
    t.labels
      .filter(
        (l) => l.startsWith('needs-') || ['planning', 'deciding', 'for-maintainer'].includes(l),
      )
      .map((l) => chip(l, 'bad')),
    t.column === 'queue' &&
      t.blockers.length > 0 &&
      h(
        'p',
        { class: 'dim' },
        'blocked by ',
        t.blockers.map((n) => [issueLink(n), ' ']),
      ),
    prChip(t.pr),
    t.notes.report &&
      h(
        'details',
        null,
        h('summary', null, t.notes.report.who),
        h('p', null, t.notes.report.text),
        link(t.notes.report.url, 'comment'),
      ),
  );
}

function runRow(r) {
  return h(
    'tr',
    null,
    h(
      'td',
      null,
      new Date(r.started).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }),
    ),
    h('td', null, r.role ?? '—'),
    h('td', null, r.stage ?? '—'),
    h('td', null, r.issue ? issueLink(r.issue) : '—'),
    h('td', null, chip(r.result, r.running ? 'run' : TONE[r.result])),
    h('td', null, span(r.started, r.ended)),
    h('td', null, link(r.url, 'log')),
  );
}

function featureRow(f) {
  const state =
    f.state === 'closed'
      ? chip('done', 'ok')
      : f.openDesigns.length
        ? chip('design open', 'warn')
        : f.blockers.length
          ? h(
              'span',
              { class: 'dim' },
              'blocked by ',
              f.blockers.map((n) => [issueLink(n), ' ']),
            )
          : f.released
            ? chip('released', 'run')
            : null;
  return h(
    'li',
    null,
    issueLink(f.number),
    h('span', { class: 'name' }, link(f.url, f.title)),
    h('progress', { max: f.total || 1, value: f.state === 'closed' ? f.total || 1 : f.done }),
    h('span', { class: 'dim count' }, f.total ? `${f.done}/${f.total}` : 'no tasks'),
    h('span', null, state),
  );
}

function draw(model) {
  const { waiting, tasks, runs, phases } = model;
  const fill = (id, nodes, empty) =>
    document
      .getElementById(id)
      .replaceChildren(...(nodes.length ? nodes : [h('p', { class: 'dim' }, empty)]));
  fill('waiting', waiting.map(waitingCard), 'Nothing waits for you.');
  fill(
    'board',
    COLUMNS.map((column) => {
      const cards = tasks.filter((t) => t.column === column);
      return h(
        'div',
        { class: `column ${cards.length ? '' : 'empty'}` },
        h('h4', null, `${column} ${cards.length || ''}`),
        cards.map(taskCard),
      );
    }),
    'No open Tasks.',
  );
  fill(
    'runs',
    runs.length
      ? [
          h(
            'table',
            null,
            h(
              'tr',
              null,
              ['Started', 'Role', 'Stage', 'Issue', 'Result', 'Took', ''].map((t) =>
                h('th', null, t),
              ),
            ),
            runs.slice(0, 30).map(runRow),
          ),
        ]
      : [],
    'No agent runs.',
  );
  fill(
    'progress',
    phases.map((p) =>
      h(
        'div',
        { class: 'phase' },
        h('h4', null, p.number ? [issueLink(p.number), ' '] : null, p.title),
        p.features.length
          ? h('ul', null, p.features.map(featureRow))
          : h('p', { class: 'dim' }, 'no Features yet'),
      ),
    ),
    'No Phases or Features.',
  );
}

async function refresh() {
  if (loading) return;
  loading = true;
  clearTimeout(timer);
  const status = document.getElementById('status');
  const error = document.getElementById('error');
  status.textContent = 'Loading…';
  try {
    draw(await load());
    error.hidden = true;
    status.textContent = `Updated ${new Date().toLocaleTimeString()} · ${left ?? '?'} requests left`;
  } catch (e) {
    error.textContent = e.message;
    error.hidden = false;
    status.textContent = 'Not updated';
  }
  loading = false;
  timer = setTimeout(refresh, (token ? 1 : 10) * 60_000);
}

function showTokenState() {
  document.getElementById('anonymous').hidden = Boolean(token);
}

document.getElementById('refresh').addEventListener('click', refresh);
document.getElementById('save').addEventListener('click', () => {
  token = document.getElementById('token').value.trim();
  store.set('token', token);
  document.getElementById('token').value = '';
  showTokenState();
  refresh();
});
showTokenState();
refresh();
