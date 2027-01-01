// What the build scripts of the packages share.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = fileURLToPath(new URL('../../', import.meta.url));
/** Where the release files are written. */
export const DIST = path.join(REPO, 'dist');
/** A build-time tool: `ui` serves the browser a built copy of it (basics/01 §3.1). */
const BUILD_TIME = '@kapsle/ui-sdk';

export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

export const npm = (args, cwd) =>
  execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

/** Packs the package in `cwd` into `destination`; returns the path of the tarball. */
export function pack(cwd, destination) {
  const [packed] = JSON.parse(npm(['pack', '--json', '--pack-destination', destination], cwd));
  return path.join(destination, packed.filename);
}

/** Puts the files npm would publish of a workspace package into `dir`. */
export function unpack(name, dir, work) {
  mkdirSync(dir, { recursive: true });
  const tarball = pack(path.join(REPO, 'packages', name), work);
  execFileSync('tar', ['-xzf', tarball, '-C', dir, '--strip-components=1']);
  removeTests(path.join(dir, 'dist'));
}

/** Not every `files` of a package leaves out its tests and fakes (basics/03 §1.1.6). */
function removeTests(dist) {
  rmSync(path.join(dist, 'testing'), { recursive: true, force: true });
  for (const file of readdirSync(dist, { recursive: true })) {
    if (/\.test(-d)?\./.test(path.basename(file))) rmSync(path.join(dist, file), { force: true });
  }
}

/** Changes the manifest in `dir` to what is true inside the tarball. */
export function rewriteManifest(dir, change) {
  const file = path.join(dir, 'package.json');
  const manifest = readJson(file);
  delete manifest.scripts;
  delete manifest.devDependencies;
  delete manifest.dependencies?.[BUILD_TIME];
  // the fakes are not published (basics/03 §1.1.6)
  for (const subpath of Object.keys(manifest.exports ?? {})) {
    if (/^\.\/testing(\/|$)/.test(subpath)) delete manifest.exports[subpath];
  }
  change?.(manifest);
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

/** Adds the license and the notice of the repository to the package in `dir`. */
export function addLicense(dir) {
  for (const file of ['LICENSE.md', 'NOTICE']) {
    copyFileSync(path.join(REPO, file), path.join(dir, file));
  }
  // npm packs the license by itself, but not the notice
  rewriteManifest(dir, (manifest) => {
    manifest.files = [...manifest.files, 'NOTICE'];
  });
}

/** Builds the release tarball of a published workspace package in `dist/`; returns its path. */
export function packPublished(name, work) {
  const stage = path.join(work, name);
  unpack(name, stage, work);
  rewriteManifest(stage);
  addLicense(stage);
  const tarball = pack(stage, DIST);
  process.stdout.write(`${tarball}\n`);
  return tarball;
}

export const versionOf = (name) =>
  readJson(path.join(REPO, 'packages', name, 'package.json')).version;

/** apt sorts `~next.1` before the final version, and `-next.1` after it (basics/08 §3). */
export const debianVersion = (version) => version.replace('-', '~');
