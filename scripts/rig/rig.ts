// The job `rig` of a rig run: docs/dev/design/test-rig/03-Runs.md §3. It runs on the host, in the
// unpacked archive of the job `build`, with no npm and no build:
//
//   node scripts/rig/rig.ts --suite full|soak|rig05,rig06 [--dut MC.02|MC.03] <dir>
//
// It writes the results for the job `report` into <dir> (`rig-results.ts`), also after a failure.
// Exit code 0: green. 1: red or rig broken; only an error that stands on stderr leaves <dir>
// unwritten. 2: refused, nothing was moved.
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { openRig } from './open-rig.ts';
import { readHost } from './read-host.ts';
import { runRigJob } from './rig-job.ts';
import { createRigTests } from './rig-tests.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** Where the host has it (test-rig/02 §1). */
const RIG_FILE = '/etc/kapsle-rig/rig.yaml';
const USAGE = 'usage: rig.ts --suite full|soak|rig05,rig06 [--dut MC.02|MC.03] <dir>';

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { suite: { type: 'string' }, dut: { type: 'string', default: '' } },
  });
  const [outDir, ...more] = positionals;
  if (values.suite === undefined || outDir === undefined || more.length > 0) throw new Error(USAGE);

  const done = await runRigJob(
    { root: ROOT, outDir, suite: values.suite, dut: values.dut },
    { openRig: () => openRig(RIG_FILE), tests: createRigTests(ROOT), readHost },
  );
  if (!done.ok) {
    process.stderr.write(`${done.kind}: ${done.message}\n`);
    return 2;
  }
  process.stdout.write(`${done.results.result}\n`);
  return done.results.result === 'green' ? 0 : 1;
}

process.exitCode = await main();
