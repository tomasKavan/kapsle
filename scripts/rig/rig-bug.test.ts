// The Bug of a red rig run: test-rig/03 §6. GitHub is the fake repository. What must not be in the
// text: rig-redact.test.ts.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import type { DutName } from '@kapsle/rig';

import { FakeReportGitHub, type FakeIssue } from './fake-report-github.ts';
import { findLastGreen, type LastGreen } from './last-green.ts';
import type { AnalysedCause, Failure } from './rig-analysis.ts';
import { MAX_BUGS, reportBugs, type RedRun } from './rig-bug.ts';
import { runReport } from './rig-report.ts';
import {
  RESULTS_FILE,
  type DutResult,
  type FileAttempt,
  type FileResult,
  type RigResults,
} from './rig-results.ts';

const TMP = mkdtempSync(path.join(tmpdir(), 'rig-bug-'));
after(() => {
  rmSync(TMP, { recursive: true, force: true });
});

const SHA = '0123456789abcdef0123456789abcdef01234567';
const GREEN_SHA = 'def5678def5678def5678def5678def5678def56';
/** What GitHub takes for the text of an issue or a comment, and for a title. */
const MAX_BODY = 65_536;
const MAX_TITLE = 256;

const RIG06 = 'rig06-extension-lost';
const RIG02 = 'rig02-di';

const redAttempt = (message: string): FileAttempt => ({
  green: false,
  failedTests: [{ title: 'Extensions > [14 §10] a case', message }],
});

function redFile(
  name: string,
  result: 'always' | 'sometimes' | 'once' = 'always',
  message = 'got false',
): FileResult {
  const red = redAttempt(message);
  const attempts = { always: [red, red], sometimes: [red, { green: true } as const], once: [red] };
  return { file: `${name}.test.ts`, result, attempts: attempts[result] };
}

function dutResult(dut: DutName, fields: Partial<DutResult>): DutResult {
  const value = { ok: true, value: '0.1.0' } as const;
  return {
    dut,
    files: [],
    notRun: [],
    journal: { ok: true, value: `${dut}/journal.log` },
    configCheck: { ok: true, value: { code: 0, output: '' } },
    versions: { kapsle: value, kapsleUnipi: value, node: value, debian: value },
    ...fields,
  };
}

const onDut = (dut: DutName, ...files: readonly FileResult[]): DutResult =>
  dutResult(dut, { files });

interface Options {
  readonly causes?: readonly AnalysedCause[];
  readonly lastGreen?: LastGreen;
  readonly problems?: readonly string[];
  readonly journal?: string;
}

function resultsOf(runs: readonly DutResult[], problems: readonly string[] = []): RigResults {
  return {
    commit: { sha: SHA, onMain: true },
    checksum: 'c'.repeat(64),
    suite: 'full',
    duts: runs.map(({ dut }) => dut),
    result: 'red',
    problems,
    selfCheck: { ok: true },
    runs,
    hide: { addresses: [], hostNames: [], serialNumbers: [], unread: [] },
  };
}

function redRun(runs: readonly DutResult[], options: Options = {}): RedRun {
  const { causes, lastGreen = { kind: 'commit', sha: GREEN_SHA }, problems, journal } = options;
  const text = journal ?? 'a log line\n';
  return {
    results: resultsOf(runs, problems),
    journals: new Map(runs.map(({ dut }) => [dut, { ok: true, value: text }])),
    lastGreen,
    analysis: causes === undefined ? undefined : { causes },
  };
}

function causeOf(failures: readonly Failure[], fields: Partial<AnalysedCause> = {}): AnalysedCause {
  return {
    title: 'The line is lost',
    failures,
    evidence: 'IE.02: no reply',
    analysis: 'The timer starts late. Suspects: #312, #318.',
    recommendation: 'A) start it earlier — A, because it is short',
    openBug: null,
    ...fields,
  };
}

const failure = (name: string, dut: DutName = 'MC.02'): Failure => ({
  dut,
  file: `${name}.test.ts`,
});

const bugsOf = (github: FakeReportGitHub): FakeIssue[] =>
  github.writes.flatMap((call) => {
    if (call.op !== 'createBug') return [];
    const found = [...github.issues.values()].find(({ body }) => body === call.bug.body);
    return found === undefined ? [] : [found];
  });

async function post(run: RedRun, github = new FakeReportGitHub()): Promise<FakeIssue[]> {
  assert.deepEqual(await reportBugs(run, github), []);
  return bugsOf(github);
}

async function postOne(run: RedRun): Promise<FakeIssue> {
  const [bug, ...more] = await post(run);
  assert.ok(bug, 'no Bug');
  assert.equal(more.length, 0, 'more than one Bug');
  return bug;
}

const TWO = ['## Failed', '## Evidence'];
const FOUR = [...TWO, '## Analysis', '## Recommendation'];

const headingsOf = (body: string): string[] =>
  body.split('\n').filter((line) => line.startsWith('## '));

function sectionOf(body: string, heading: string): string {
  const from = body.indexOf(`${heading}\n`);
  assert.notEqual(from, -1, `no ${heading} in\n${body}`);
  const to = body.indexOf('\n## ', from + 1);
  return body.slice(from, to === -1 ? undefined : to);
}

const firstLine = (body: string): string => body.split('\n')[0] ?? '';

/** What GitHub renders as text: without code blocks and code spans. Fails on an open code block. */
function textOutsideCode(body: string): string {
  const outside: string[] = [];
  let fence = '';
  for (const line of body.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    const [, run = '', rest = ''] = mark ?? [];
    if (fence !== '') {
      if (run.startsWith(fence) && rest.trim() === '') fence = '';
    } else if (run !== '' && !(run.startsWith('`') && rest.includes('`'))) {
      fence = run;
    } else {
      outside.push(line);
    }
  }
  assert.equal(fence, '', 'a code block stays open');
  return outside.join('\n').replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, '');
}

describe('the section Failed', () => {
  for (const [result, count] of [
    ['always', '2 of 2'],
    ['sometimes', '1 of 2'],
    ['once', '1 of 1'],
  ] as const) {
    test(`[test-rig/03 §6] the file, the DUT, ${result} (${count}), the commits and the message`, async () => {
      const file = redFile(RIG06, result, 'Expected: IE.02 · Got: empty after 30 s');

      const { body } = await postOne(redRun([onDut('MC.02', file)]));

      const failed = sectionOf(body, '## Failed');
      assert.ok(failed.includes(`\`${RIG06}\` on MC.02 — ${result} (${count})`), failed);
      assert.match(failed, /Commit `?0123456[0-9a-f]*`? · last green `?def5678[0-9a-f]*`?/);
      assert.ok(failed.includes('Expected: IE.02 · Got: empty after 30 s'), failed);
    });
  }

  test('[test-rig/03 §6] what failed outside a test is there too', async () => {
    const attempt = { green: false, failedTests: [], problem: 'no end after 10 min' } as const;
    const file = { ...redFile(RIG06), attempts: [attempt, attempt] };

    const { body } = await postOne(redRun([onDut('MC.02', file)]));

    assert.ok(sectionOf(body, '## Failed').includes('no end after 10 min'), body);
  });

  test('[test-rig/03 §6] no last green commit, or GitHub did not tell it: the Bug says which', async () => {
    const lineFor = async (lastGreen: LastGreen): Promise<string> => {
      const { body } = await postOne(redRun([onDut('MC.02', redFile(RIG06))], { lastGreen }));
      const line = body.split('\n').find((one) => one.startsWith('Commit '));
      assert.ok(line, body);
      assert.match(line, /last green\W*[a-z]/i);
      return line;
    };

    const none = await lineFor({ kind: 'none' });
    const unknown = await lineFor({ kind: 'unknown', message: 'GitHub: 502' });

    assert.notEqual(none, unknown);
  });

  test('[test-rig/03 §6] a DUT that could not be used is one failure, with its reason', async () => {
    const problem = 'it does not answer over SSH';
    const notRun = [`${RIG02}.test.ts`, `${RIG06}.test.ts`];

    const { body } = await postOne(redRun([dutResult('MC.02', { problem, notRun })]));

    assert.equal(firstLine(body), '<!-- rig-cause: MC.02 -->');
    const failed = sectionOf(body, '## Failed');
    assert.match(failed, /MC\.02/);
    assert.ok(failed.includes(problem), failed);
  });

  test('[test-rig/03 §4] the last reset failed too: the Bug names it', async () => {
    const problems = ['last reset: IE.05 does not answer'];

    const { body } = await postOne(redRun([onDut('MC.02', redFile(RIG06))], { problems }));

    assert.match(body, /reset.*IE\.05 does not answer/);
  });
});

describe('the last green commit', () => {
  const A = 'a'.repeat(40);
  const B = 'b'.repeat(40);
  const C = 'c'.repeat(40);
  const D = 'd'.repeat(40);

  function newGitHub(): FakeReportGitHub {
    const github = new FakeReportGitHub();
    github.addCommits(A, B, C, SHA, D);
    return github;
  }

  test('[test-rig/03 §6] the nearest older commit whose status rig is success', async () => {
    const github = newGitHub();
    github.addStatus(A, 'success');
    github.addStatus(B, 'success');
    github.addStatus(C, 'failure');
    github.addStatus(C, 'success', 'ci');
    github.addStatus(SHA, 'success');
    github.addStatus(D, 'success');

    assert.deepEqual(await findLastGreen(SHA, github), { kind: 'commit', sha: B });
  });

  test('[test-rig/03 §6] there is none yet', async () => {
    const github = newGitHub();
    github.addStatus(B, 'failure');

    assert.deepEqual(await findLastGreen(SHA, github), { kind: 'none' });
  });

  for (const op of ['commitsBefore', 'stateOf'] as const) {
    test(`[test-rig/03 §6] ${op} fails: it is unknown, not none`, async () => {
      const github = newGitHub();
      github.addStatus(A, 'success');
      github.fail((call) => call.op === op);

      assert.equal((await findLastGreen(SHA, github)).kind, 'unknown');
    });
  }
});

describe('the sections', () => {
  test('[test-rig/03 §6] with the Analyst: four, in order, with its texts', async () => {
    const cause = causeOf([failure(RIG06)]);

    const bug = await postOne(redRun([onDut('MC.02', redFile(RIG06))], { causes: [cause] }));

    assert.equal(bug.title, cause.title);
    assert.deepEqual(headingsOf(bug.body), FOUR);
    assert.ok(sectionOf(bug.body, '## Evidence').includes(cause.evidence), bug.body);
    assert.ok(sectionOf(bug.body, '## Analysis').includes(cause.analysis), bug.body);
    assert.ok(sectionOf(bug.body, '## Recommendation').includes(cause.recommendation), bug.body);
  });

  test('[test-rig/03 §6] without the Analyst: Evidence is the end of the journal', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `entry-${String(i + 1)}.`);
    const journal = `${lines.join('\n')}\n`;

    const { body } = await postOne(redRun([onDut('MC.02', redFile(RIG06))], { journal }));

    assert.deepEqual(headingsOf(body), TWO);
    const evidence = sectionOf(body, '## Evidence');
    assert.ok(evidence.includes(lines.slice(-20).join('\n')), evidence);
    assert.ok(!evidence.includes('entry-10.'), evidence);
  });

  test('[test-rig/03 §6] a journal that could not be read does not stop the Bug', async () => {
    const run = redRun([onDut('MC.02', redFile(RIG06))]);

    const { body } = await postOne({
      ...run,
      journals: new Map([['MC.02', { ok: false, reason: 'no answer' }]]),
    });

    assert.deepEqual(headingsOf(body), TWO);
  });

  const good = causeOf([failure(RIG06)]);
  const NO_TEXT: readonly (readonly [string, string | undefined])[] = [
    ['missing', undefined],
    ['empty', ''],
    ['no JSON', 'The line is lost.'],
    ['of another form', JSON.stringify({ causes: [{ ...good, analysis: 7 }] })],
    ['without causes', JSON.stringify({ title: 'The line is lost' })],
  ];

  /** The whole job, with the file of the Analyst. */
  async function bugOfJob(text: string | undefined): Promise<FakeIssue> {
    const dir = mkdtempSync(path.join(TMP, 'd-'));
    mkdirSync(path.join(dir, 'MC.02'));
    writeFileSync(path.join(dir, 'MC.02', 'journal.log'), 'a log line\n');
    const results = resultsOf([onDut('MC.02', redFile(RIG06))]);
    writeFileSync(path.join(dir, RESULTS_FILE), JSON.stringify(results));
    const analysisFile = path.join(dir, 'analysis.json');
    if (text !== undefined) writeFileSync(analysisFile, text);
    const github = new FakeReportGitHub();
    github.addCommits(GREEN_SHA, SHA);

    assert.deepEqual(await runReport({ dir, analysisFile }, github), { ok: true });

    const [bug, ...more] = bugsOf(github);
    assert.ok(bug, 'no Bug');
    assert.equal(more.length, 0);
    return bug;
  }

  for (const [what, text] of NO_TEXT) {
    test(`[test-rig/03 §6] the text of the Analyst is ${what}: the first two only`, async () => {
      const { body } = await bugOfJob(text);

      assert.deepEqual(headingsOf(body), TWO);
      assert.ok(sectionOf(body, '## Evidence').includes('a log line'), body);
    });
  }

  test('[test-rig/03 §6] the text of the Analyst is read from its file', async () => {
    const { title, body } = await bugOfJob(JSON.stringify({ causes: [good] }));

    assert.equal(title, good.title);
    assert.deepEqual(headingsOf(body), FOUR);
  });
});

describe('one Bug for each cause', () => {
  test('[test-rig/03 §6] it has the label rig and no other', async () => {
    const bug = await postOne(redRun([onDut('MC.02', redFile(RIG06))]));

    assert.deepEqual([...bug.labels], ['rig']);
    assert.equal(firstLine(bug.body), `<!-- rig-cause: ${RIG06} -->`);
  });

  test('[test-rig/03 §6] two failed files with one cause make one Bug', async () => {
    const causes = [causeOf([failure(RIG06), failure(RIG02)])];
    const run = redRun([onDut('MC.02', redFile(RIG02), redFile(RIG06))], { causes });

    const { body } = await postOne(run);

    assert.equal(firstLine(body), `<!-- rig-cause: ${RIG02} ${RIG06} -->`);
    const failed = sectionOf(body, '## Failed');
    for (const name of [RIG02, RIG06]) assert.ok(failed.includes(`\`${name}\` on MC.02`), failed);
  });

  test('[test-rig/03 §6] without the Analyst one file that failed on both DUTs makes one Bug', async () => {
    const run = redRun([onDut('MC.02', redFile(RIG02)), onDut('MC.03', redFile(RIG02))]);

    const { body } = await postOne(run);

    const failed = sectionOf(body, '## Failed');
    for (const dut of ['MC.02', 'MC.03']) assert.ok(failed.includes(`on ${dut}`), failed);
  });

  test('[test-rig/03 §6] a failure the Analyst did not name gets a Bug with two sections', async () => {
    const causes = [causeOf([failure(RIG06)])];

    const bugs = await post(redRun([onDut('MC.02', redFile(RIG02), redFile(RIG06))], { causes }));

    assert.deepEqual(
      bugs.map(({ body }) => [firstLine(body), headingsOf(body)]),
      [
        [`<!-- rig-cause: ${RIG06} -->`, FOUR],
        [`<!-- rig-cause: ${RIG02} -->`, TWO],
      ],
    );
  });

  test('[test-rig/03 §6] a failure named twice is in the first cause, one the run does not have in none', async () => {
    const causes = [
      causeOf([failure(RIG06), failure('rig09-dali')], { title: 'first' }),
      causeOf([failure(RIG06)], { title: 'second' }),
    ];

    const bug = await postOne(redRun([onDut('MC.02', redFile(RIG06))], { causes }));

    assert.equal(bug.title, 'first');
    assert.equal(firstLine(bug.body), `<!-- rig-cause: ${RIG06} -->`);
    assert.ok(!bug.body.includes('rig09'), bug.body);
  });
});

describe('at most 5 Bugs', () => {
  const names = (count: number): string[] =>
    Array.from({ length: count }, (_, i) => `rig${String(i + 11)}-case`);
  const runOf = (count: number): RedRun =>
    redRun([onDut('MC.02', ...names(count).map((name) => redFile(name)))], {
      causes: names(count).map((name) => causeOf([failure(name)], { title: `cause ${name}` })),
    });

  test('[test-rig/03 §6] 5 causes: 5 Bugs, each with its own file only', async () => {
    const bugs = await post(runOf(5));

    assert.equal(MAX_BUGS, 5);
    assert.deepEqual(
      bugs.map(({ body }) => names(5).filter((name) => body.includes(name))),
      names(5).map((name) => [name]),
    );
  });

  test('[test-rig/03 §6] 7 causes: 5 Bugs, the last one lists the other 2', async () => {
    const bugs = await post(runOf(7));

    assert.deepEqual(
      bugs.map(({ body }) => names(7).filter((name) => body.includes(name))),
      [...names(4).map((name) => [name]), names(7).slice(4)],
    );
  });

  test('[test-rig/03 §6] a comment on an open Bug is none of the 5', async () => {
    const github = new FakeReportGitHub();
    const open = names(2).map((name, i) =>
      github.addIssue(500 + i, {
        type: 'Bug',
        labels: ['rig'],
        body: `<!-- rig-cause: ${name} -->\n`,
      }),
    );

    const bugs = await post(runOf(7), github);

    assert.equal(bugs.length, 5);
    for (const { comments } of open) assert.equal(comments.length, 1);
    for (const { body } of bugs) assert.equal(names(7).filter((n) => body.includes(n)).length, 1);
  });

  test('[test-rig/03 §6] a Bug that fails does not stop the others', async () => {
    const github = new FakeReportGitHub();
    github.fail((call) => call.op === 'createBug' && call.bug.title === 'cause rig11-case');

    const problems = await reportBugs(runOf(3), github);

    assert.equal(problems.length, 1, problems.join('\n'));
    assert.deepEqual(
      [...github.issues.values()].map(({ title }) => title),
      ['cause rig12-case', 'cause rig13-case'],
    );
  });
});

describe('the same cause again', () => {
  const run = redRun([onDut('MC.02', redFile(RIG02))]);

  /** The repository after a first run, with its Bug. */
  async function afterFirst(): Promise<{ github: FakeReportGitHub; bug: FakeIssue }> {
    const github = new FakeReportGitHub();
    const [bug] = await post(run, github);
    assert.ok(bug, 'no Bug');
    return { github, bug };
  }

  test('[test-rig/03 §6] an open Bug gets a comment, also when the file failed on the other DUT', async () => {
    const { github, bug } = await afterFirst();

    await reportBugs(redRun([onDut('MC.03', redFile(RIG02, 'sometimes'))]), github);

    assert.equal(github.issues.size, 1);
    assert.equal(bug.comments.length, 1);
    const [comment = ''] = bug.comments;
    assert.ok(comment.includes(`\`${RIG02}\` on MC.03 — sometimes (1 of 2)`), comment);
    assert.deepEqual(headingsOf(comment), TWO);
  });

  for (const [what, change] of [
    ['the Bug is closed', (bug: FakeIssue) => (bug.open = false)],
    ['the issue has no label rig', (bug: FakeIssue) => bug.labels.delete('rig')],
    ['the issue is no Bug', (bug: FakeIssue) => (bug.type = 'Task')],
  ] as const) {
    test(`[test-rig/03 §6] ${what}: a new Bug`, async () => {
      const { github, bug } = await afterFirst();
      change(bug);

      await reportBugs(run, github);

      assert.equal(github.issues.size, 2);
      assert.deepEqual(bug.comments, []);
    });
  }

  test('[test-rig/03 §6] the Analyst names an open Bug with other files: a comment there', async () => {
    const github = new FakeReportGitHub();
    const open = github.addIssue(500, { type: 'Bug', labels: ['rig'], body: 'by hand' });
    const causes = [causeOf([failure(RIG02)], { openBug: 500 })];

    await reportBugs(redRun([onDut('MC.02', redFile(RIG02))], { causes }), github);

    assert.equal(github.issues.size, 1);
    assert.deepEqual(headingsOf(open.comments[0] ?? ''), FOUR);
  });

  for (const [what, fields] of [
    ['closed', { open: false, labels: ['rig'] }],
    ['not of the rig', { labels: [] }],
  ] as const) {
    test(`[test-rig/03 §6] the Analyst names a Bug that is ${what}: a new Bug`, async () => {
      const github = new FakeReportGitHub();
      const named = github.addIssue(500, { type: 'Bug', ...fields });
      const causes = [causeOf([failure(RIG02)], { openBug: 500 })];

      await reportBugs(redRun([onDut('MC.02', redFile(RIG02))], { causes }), github);

      assert.equal(github.issues.size, 2);
      assert.deepEqual(named.comments, []);
    });
  }
});

describe('text from outside', () => {
  const EVIL = ['```', '~~~', '`````', '@somebody OUTSIDE', '````'].join('\n');

  test('[test-rig/03 §6] log lines and messages cannot leave their code block or mention a user', async () => {
    const run = redRun([onDut('MC.02', redFile(RIG06, 'always', EVIL))], { journal: EVIL });

    const text = textOutsideCode((await postOne(run)).body);

    assert.doesNotMatch(text, /OUTSIDE/);
    assert.doesNotMatch(text, /@somebody/);
  });

  test('[test-rig/03 §6] the evidence of the Analyst stays in its block, and no text of it mentions a user', async () => {
    const mention = 'Ask @somebody or @some/team.';
    const fields = { evidence: EVIL, analysis: mention, recommendation: mention };
    const causes = [causeOf([failure(RIG06)], fields)];

    const { body } = await postOne(redRun([onDut('MC.02', redFile(RIG06))], { causes }));

    const text = textOutsideCode(body);
    assert.doesNotMatch(text, /OUTSIDE/);
    assert.doesNotMatch(text, /@some/);
  });

  test('[test-rig/03 §6] a very long log, message or analysis stays below the limit of GitHub', async () => {
    const long = 'a long line of a log '.repeat(10_000);
    const file = redFile(RIG06, 'always', long);
    const fields = { title: long, evidence: long, analysis: long, recommendation: long };
    for (const causes of [undefined, [causeOf([failure(RIG06)], fields)]]) {
      const options = causes === undefined ? { journal: long } : { journal: long, causes };

      const { title, body } = await postOne(redRun([onDut('MC.02', file)], options));

      assert.ok(body.length <= MAX_BODY, String(body.length));
      assert.ok(title.length <= MAX_TITLE, String(title.length));
      assert.equal(firstLine(body), `<!-- rig-cause: ${RIG06} -->`);
      assert.ok(body.includes(`\`${RIG06}\` on MC.02 — always (2 of 2)`));
      textOutsideCode(body); // every code block is closed
    }
  });
});
