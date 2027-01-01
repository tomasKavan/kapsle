// The job `build` of a rig run: docs/dev/design/test-rig/03-Runs.md §3.
//
//   npm run rig:build -- <file>    from a checkout of the commit after `npm ci`, with its whole
//                                  history; writes the archive for the host, a .tar.gz, and prints
//                                  the commit and the checksum of the build
//
// Environment: GH_TOKEN, with Actions read on `kapsle`; only a commit on `main` needs it.
// Exit code 1, with the reason: no archive was written.
import { fileURLToPath } from 'node:url';

import { runBuildJob } from './build-job.ts';
import { createKapsleGitHub } from './kapsle-github.ts';
import { packRigArchive } from './rig-archive.ts';
import { runCommand } from './run-command.ts';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
// Our own choice, not measured: a generous upper bound.
const BUILD_TIMEOUT_MS = 20 * 60_000;

async function main(args: readonly string[]): Promise<number> {
  const [file, ...more] = args;
  if (file === undefined || more.length > 0) {
    process.stderr.write('usage: npm run rig:build -- <file>\n');
    return 1;
  }
  const result = await runBuildJob(
    { repo: REPO, file },
    {
      // eslint-disable-next-line no-restricted-syntax -- the one setting of this command
      github: createKapsleGitHub({ token: process.env['GH_TOKEN'] ?? '' }),
      packRelease: async (repo) => {
        const options = { cwd: repo, timeoutMs: BUILD_TIMEOUT_MS };
        await runCommand('npm', ['run', 'pack:release'], options);
      },
      packArchive: packRigArchive,
    },
  );
  if (!result.ok) {
    process.stderr.write(`${result.kind}: ${result.message}\n`);
    return 1;
  }
  const { sha, onMain } = result.commit;
  process.stdout.write(`commit ${sha}, ${onMain ? 'on main' : 'not on main'}\n`);
  process.stdout.write(`checksum of the build ${result.checksum}\n`);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
