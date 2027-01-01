// Packs only the archive for the host, from release files that are there already; `build.ts` does the
// whole job.
//
//   node scripts/rig/archive.ts --repo <checkout> --release-files <dir> --commit <sha> [--on-main] <file>
//
// It asks neither git nor GitHub, so it works in a shallow checkout and in a copy of one. What is in
// the archive: `rig-archive.ts`. Exit code 1, with the reason: no archive was written.
import { parseArgs } from 'node:util';

import { checkReleaseFiles } from './release-files.ts';
import { packRigArchive } from './rig-archive.ts';

const USAGE =
  'usage: archive.ts --repo <checkout> --release-files <dir> --commit <sha> [--on-main] <file>';

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      repo: { type: 'string' },
      'release-files': { type: 'string' },
      commit: { type: 'string' },
      'on-main': { type: 'boolean', default: false },
    },
  });
  const { repo, 'release-files': releaseFiles, commit: sha, 'on-main': onMain } = values;
  const [file, ...more] = positionals;
  if (repo === undefined || releaseFiles === undefined || sha === undefined) throw new Error(USAGE);
  if (file === undefined || more.length > 0) throw new Error(USAGE);
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`--commit needs all 40 digits, it is '${sha}'`);

  const checked = await checkReleaseFiles(releaseFiles);
  if (!checked.ok) throw new Error(checked.problems.join('\n'));
  await packRigArchive({ repo, releaseFiles, commit: { sha, onMain }, file });
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
