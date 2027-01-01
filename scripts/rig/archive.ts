// Packs only the archive for the host, from release files that are there already; `build.ts` does the
// whole job.
//
//   node scripts/rig/archive.ts --repo <checkout> --release-files <dir> --commit <sha> [--on-main] <file>
//
// It asks neither git nor GitHub, so it works in a shallow checkout and in a copy of one. What is in
// the archive: `rig-archive.ts`. Exit code 1, with the reason: no archive was written.
throw new Error('NotImplemented: rig archive');
