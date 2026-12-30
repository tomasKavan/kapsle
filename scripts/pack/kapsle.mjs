// Builds the tarball of the public npm package `kapsle`: docs/dev/design/basics/01-Package.md §3.1.
//
//   npm run pack:kapsle     from a checkout after `npm ci`; builds, then writes
//                           dist/kapsle-<version of packages/main>.tgz
//
// The package is `packages/main` under its public name, with the built-ins in its `node_modules`.
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { addLicense, DIST, pack, rewriteManifest, unpack } from './npm.mjs';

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
  addLicense(stage);

  mkdirSync(DIST, { recursive: true });
  process.stdout.write(`${pack(stage, DIST)}\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
