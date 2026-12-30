// What the build scripts of the packages share.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = fileURLToPath(new URL('../../', import.meta.url));
/** Where the release files are written. */
export const DIST = path.join(REPO, 'dist');

export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

export const npm = (args, cwd) =>
  execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

/** Packs the package in `cwd` into `destination`; returns the path of the tarball. */
export function pack(cwd, destination) {
  const [packed] = JSON.parse(npm(['pack', '--json', '--pack-destination', destination], cwd));
  return path.join(destination, packed.filename);
}
