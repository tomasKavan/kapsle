/**
 * The plugin roots and the state dir of 04 §9, written to a temp directory, for the
 * tests of plugin assembly in `main` (04 §11).
 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import type { PluginSource } from '@kapsle/module-sdk';

import type { AssemblePluginsInput } from '../assemble-plugins.js';

export interface PluginRootFixture {
  /** Holds `plugins/`; nothing is in it until something is written. */
  readonly stateDir: string;
  /** `plugins/` of the state dir (04 §9.2). */
  readonly pluginsDir: string;
  /** Writes a package with this `kapsle` block into a root. The user root is `current`. */
  add(source: PluginSource, name: string, kapsle: unknown): Promise<void>;
  /** Writes a package into the generation `gen`, without touching any link. */
  addToGeneration(gen: string, name: string, kapsle: unknown): Promise<void>;
  /** Points `current`, `next` or `previous` at a generation. */
  link(pointer: 'current' | 'next' | 'previous', gen: string): Promise<void>;
  /** Writes `plugins.json` with exactly this text. */
  writePluginsJson(text: string): Promise<void>;
  /** The built-in owner of the `driver` kind (04 §5.2). */
  addHost(): Promise<void>;
  /** All three roots, with `kapsle` 1.4.0. */
  input(): Required<AssemblePluginsInput>;
  remove(): Promise<void>;
}

/** A `kapsle` block of format 2. */
export const block = (keys: Readonly<Record<string, unknown>> = {}): object => ({
  manifest: 2,
  ...keys,
});

/** The block of a healthy plugin package with one driver, `<namespace>.one`. */
export const driverBlock = (namespace: string): object =>
  block({
    namespaces: [namespace],
    requires: { kapsle: '>=1.4 <1.5' },
    contributes: [{ kind: 'driver', id: `${namespace}.one`, path: './dist/index.js' }],
  });

/** The generation `current` points at. */
const CURRENT_GENERATION = 'gen-0007';

async function writeText(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

const writePackage = (root: string, name: string, kapsle: unknown): Promise<void> =>
  writeText(
    join(root, name, 'package.json'),
    JSON.stringify({ name, version: '1.0.0', type: 'module', kapsle }),
  );

export async function createPluginRootFixture(): Promise<PluginRootFixture> {
  const dir = await mkdtemp(join(tmpdir(), 'kapsle-plugin-roots-'));
  const builtInRoot = join(dir, 'builtin', 'node_modules');
  const systemRoot = join(dir, 'system', 'node_modules');
  const stateDir = join(dir, 'state');
  const pluginsDir = join(stateDir, 'plugins');
  let hasCurrent = false;

  const addToGeneration = (gen: string, name: string, kapsle: unknown): Promise<void> =>
    writePackage(join(pluginsDir, gen, 'node_modules'), name, kapsle);

  async function link(pointer: string, gen: string): Promise<void> {
    await mkdir(join(pluginsDir, gen), { recursive: true });
    await symlink(gen, join(pluginsDir, pointer));
  }

  async function add(source: PluginSource, name: string, kapsle: unknown): Promise<void> {
    if (source !== 'user') {
      await writePackage(source === 'builtin' ? builtInRoot : systemRoot, name, kapsle);
      return;
    }
    await addToGeneration(CURRENT_GENERATION, name, kapsle);
    if (!hasCurrent) {
      hasCurrent = true;
      await link('current', CURRENT_GENERATION);
    }
  }

  return {
    stateDir,
    pluginsDir,
    add,
    addToGeneration,
    link,
    writePluginsJson: (text) => writeText(join(pluginsDir, 'plugins.json'), text),
    addHost: () =>
      add(
        'builtin',
        '@kapsle/module-sdk',
        block({ defines: [{ kind: 'driver', path: './dist/kinds.js' }] }),
      ),
    input: () => ({ builtInRoot, systemRoot, stateDir, kapsleVersion: '1.4.0' }),
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}
