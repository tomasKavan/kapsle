// The job `build` of a rig run: docs/dev/design/test-rig/03-Runs.md §3.
//
//   npm run rig:build -- <file>    from a checkout of the commit after `npm ci`, with its whole
//                                  history; writes the archive for the host, a .tar.gz, and prints
//                                  the commit and the checksum of the build
//
// Environment: GH_TOKEN, with Actions read on `kapsle`; only a commit on `main` needs it.
// Exit code 1, with the reason: no archive was written.
throw new Error('NotImplemented: rig:build');
