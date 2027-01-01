// Builds all release files of docs/dev/design/basics/08-Release.md §3.
//
//   npm run pack:release    from a checkout after `npm ci`; builds, then writes to dist/
//                             kapsle-<version>.tgz         kapsle_<Debian version>_all.deb
//                             kapsle-unipi-<version>.tgz   kapsle-unipi_<Debian version>_all.deb
//                             kapsle-client-<version>.tgz  SHA256SUMS
//                             kapsle-ui-sdk-<version>.tgz
//
// SHA256SUMS has the format of `sha256sum` and lists the six others by plain name. Every other
// `.tgz` and `.deb` is removed from dist/. The workflow `main` and the rig job `build` call it.
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { debianVersion, DIST, packPublished, versionOf } from './npm.mjs';

// `pack:debian` has written the other four
const work = mkdtempSync(path.join(tmpdir(), 'kapsle-release-'));
try {
  for (const name of ['client', 'ui-sdk']) packPublished(name, work);
} finally {
  rmSync(work, { recursive: true, force: true });
}

const files = [
  `kapsle-${versionOf('main')}.tgz`,
  ...['unipi', 'client', 'ui-sdk'].map((name) => `kapsle-${name}-${versionOf(name)}.tgz`),
  `kapsle_${debianVersion(versionOf('main'))}_all.deb`,
  `kapsle-unipi_${debianVersion(versionOf('unipi'))}_all.deb`,
].sort();

for (const name of readdirSync(DIST)) {
  if (/\.(tgz|deb)$/.test(name) && !files.includes(name)) rmSync(path.join(DIST, name));
}

const sha256 = (name) =>
  createHash('sha256')
    .update(readFileSync(path.join(DIST, name)))
    .digest('hex');
const sums = path.join(DIST, 'SHA256SUMS');
writeFileSync(sums, files.map((name) => `${sha256(name)}  ${name}\n`).join(''));
process.stdout.write(`${sums}\n`);
