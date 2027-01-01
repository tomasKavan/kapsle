// The job `report` of a rig run: docs/dev/design/test-rig/03-Runs.md §4. <dir> is the unpacked
// archive of the job `rig`. The Analyst runs between the two commands, when `bug` is true.
//
//   node scripts/rig/report.ts plan <dir>
//       writes nothing to GitHub; prints lines for $GITHUB_OUTPUT:
//         bug=true|false
//         commit=<sha>        only with bug=true
//         last-green=<sha>    only with bug=true; empty: there is none, or GitHub did not say it
//   node scripts/rig/report.ts post [--analysis <file>] <dir>
//       sets the status, `needs-rig` and the Bugs; <file>: `rig-analysis.ts`, it may be missing
//
// Environment: GH_TOKEN, of the App `kapsle-rig`.
// Exit code 0: done, also after a red run. 1: something failed, the reason is on stderr.
import { parseArgs } from 'node:util';

import { makeApi } from '../pm/github.mjs';
import { createReportGitHub } from './report-github.ts';
import { planReport, runReport } from './rig-report.ts';

const REPO = 'tomasKavan/kapsle';
// Our own choice, not measured: a generous upper bound for one call.
const CALL_TIMEOUT_MS = 30_000;
const USAGE = 'usage: report.ts plan <dir> | post [--analysis <file>] <dir>';

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { analysis: { type: 'string' } },
  });
  const [command, dir, ...more] = positionals;
  if (dir === undefined || more.length > 0) return failed([USAGE]);
  if (command !== 'plan' && command !== 'post') return failed([USAGE]);

  const github = createReportGitHub(
    makeApi({
      repo: REPO,
      // eslint-disable-next-line no-restricted-syntax -- the one setting of this command
      token: process.env['GH_TOKEN'] ?? '',
      fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) }),
    }),
  );
  if (command === 'post') {
    const done = await runReport({ dir, analysisFile: values.analysis }, github);
    return done.ok ? 0 : failed(done.problems);
  }

  const plan = await planReport(dir, github);
  if (!plan.ok) return failed([plan.message]);
  process.stdout.write(`bug=${String(plan.bug)}\n`);
  if (plan.bug) {
    const { sha, lastGreen } = plan;
    const green = lastGreen.kind === 'commit' ? lastGreen.sha : '';
    process.stdout.write(`commit=${sha}\nlast-green=${green}\n`);
    if (lastGreen.kind === 'unknown') process.stderr.write(`${lastGreen.message}\n`);
  }
  return 0;
}

function failed(problems: readonly string[]): number {
  process.stderr.write(problems.map((problem) => `${problem}\n`).join(''));
  return 1;
}

process.exitCode = await main();
