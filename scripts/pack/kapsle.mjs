// Builds the tarball of the public npm package `kapsle`: docs/dev/design/basics/01-Package.md §3.1.
//
//   npm run pack:kapsle     from a checkout after `npm ci`; builds, then writes
//                           dist/kapsle-<version of packages/main>.tgz
//
// The package is `packages/main` under its public name, with the built-ins in its `node_modules`.
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

/** basics/01 §1.1, without `main`, which is `kapsle` itself. */
const BUILT_INS = [
  'api-bootstrap',
  'api-ws',
  'driver-auth',
  'driver-dali',
  'driver-kit',
  'driver-kv-store',
  'driver-main',
  'driver-modbus-io',
  'driver-onewire',
  'driver-system',
  'hw-definitions',
  'line-kit',
  'modbus-kit',
  'module-sdk',
  'plugin-stage',
  'ui',
  'ws-kit',
];
const BUILT_IN_NAMES = new Set(BUILT_INS.map((name) => `@kapsle/${name}`));
/** The one `@kapsle/*` npm fetches for `kapsle` (basics/01 §3.1). */
const CLIENT = '@kapsle/client';
/** A build-time tool: `ui` serves the browser a built copy of it (basics/01 §3.1). */
const BUILD_TIME = '@kapsle/ui-sdk';

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

const npm = (args, cwd) =>
  execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

/** Packs the package in `cwd` into `destination`; returns the path of the tarball. */
function pack(cwd, destination) {
  const [packed] = JSON.parse(npm(['pack', '--json', '--pack-destination', destination], cwd));
  return path.join(destination, packed.filename);
}

/** Puts the files npm would publish of a workspace package into `dir`. */
function unpack(name, dir, work) {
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
function rewriteManifest(dir, change) {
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

/**
 * What npm has to fetch for `kapsle` and its built-ins: the client and the third-party packages.
 * npm takes every dependency of a bundled package for bundled and does not fetch it, so only
 * `kapsle` itself may name these; the built-ins find them one `node_modules` up.
 */
function fetched(manifests) {
  const ranges = new Map();
  for (const { name: owner, dependencies = {} } of manifests) {
    for (const [name, range] of Object.entries(dependencies)) {
      if (BUILT_IN_NAMES.has(name)) continue;
      if (name.startsWith('@kapsle/') && name !== CLIENT) {
        throw new Error(`${owner} depends on ${name}, which is neither built in nor published`);
      }
      const other = ranges.get(name);
      if (other !== undefined && other !== range) {
        throw new Error(`two ranges of ${name}: ${other} and ${range} (${owner})`);
      }
      ranges.set(name, range);
    }
  }
  return ranges;
}

const work = mkdtempSync(path.join(tmpdir(), 'kapsle-pack-'));
try {
  const stage = path.join(work, 'kapsle');
  unpack('main', stage, work);

  const builtIns = BUILT_INS.map((name) => {
    const dir = path.join(stage, 'node_modules/@kapsle', name);
    unpack(name, dir, work);
    return { dir, manifest: rewriteManifest(dir) };
  });

  const { bin } = rewriteManifest(stage, (manifest) => {
    manifest.name = 'kapsle';
    delete manifest.private;
    const inside = builtIns.map((builtIn) => builtIn.manifest);
    const dependencies = fetched([manifest, ...inside]);
    for (const { name, version } of inside) dependencies.set(name, version);
    manifest.dependencies = Object.fromEntries([...dependencies].sort());
    manifest.bundleDependencies = [...BUILT_IN_NAMES];
    // npm adds the license by itself, but not the notice
    manifest.files = [...manifest.files, 'NOTICE'];
  });
  // `tsc` does not set the mode, and `npm pack` keeps it
  chmodSync(path.join(stage, bin.kapsle), 0o755);

  for (const { dir } of builtIns) {
    rewriteManifest(dir, (manifest) => {
      manifest.dependencies = Object.fromEntries(
        Object.entries(manifest.dependencies ?? {}).filter(([name]) => BUILT_IN_NAMES.has(name)),
      );
    });
  }
  for (const file of ['LICENSE.md', 'NOTICE']) {
    copyFileSync(path.join(REPO, file), path.join(stage, file));
  }

  const out = path.join(REPO, 'dist');
  mkdirSync(out, { recursive: true });
  process.stdout.write(`${pack(stage, out)}\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
