/** The world of `stage-fixtures`, for the tests of changing `plugins.json` (04 §9.2). */
import { mkdir, readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';

import type { RootsAssembly } from '../assemble-roots.js';
import {
  changePluginsJson,
  type ChangePluginsJsonInput,
  type ChangePluginsJsonResult,
  type DecidePluginsJson,
} from '../change-plugins-json.js';
import { createStageFixture, pluginBlock, type StageFixture } from './stage-fixtures.js';

export type Change = ChangePluginsJsonInput['change'];

export const CHANGES: readonly Change[] = ['enable', 'disable'];

/** The only package of the built-in root. */
export const BUILT_IN = '@kapsle/module-sdk';

export interface PluginsJsonFixture extends StageFixture {
  /** Publishes a healthy plugin package as 1.0.0, its scope as its namespace. */
  plugin(...names: readonly string[]): void;
  /** Writes a healthy plugin package into the system root. */
  system(name: string): Promise<void>;
  change(
    change: Change,
    name: string,
    decide?: DecidePluginsJson,
  ): Promise<ChangePluginsJsonResult>;
  /** Writes a healthy `plugins.json`. */
  disabled(...names: readonly string[]): Promise<void>;
  /** Makes `plugins.json` a link to itself: reading it fails for every user, root included. */
  unreadable(): Promise<void>;
  /** The names in `plugins.json`, sorted. Throws when it is not exactly `{ "disabled": […] }`. */
  list(): Promise<readonly string[]>;
}

export async function createPluginsJsonFixture(): Promise<PluginsJsonFixture> {
  const fx = await createStageFixture();
  const file = join(fx.pluginsDir, 'plugins.json');
  const block = (name: string): object => pluginBlock(name.replace(/^@|\/.*$/g, ''));

  return {
    ...fx,
    plugin: (...names) => {
      for (const name of names) fx.publish(name, '1.0.0', { kapsle: block(name) });
    },
    system: (name) => fx.addToRoot('system', name, block(name)),
    change: (change, name, decide) =>
      changePluginsJson({
        ...fx.target,
        change,
        name,
        ...(decide === undefined ? {} : { decide }),
      }),
    disabled: (...names) => fx.writePluginsJson(JSON.stringify({ disabled: names })),
    unreadable: async () => {
      await mkdir(fx.pluginsDir, { recursive: true });
      await symlink('plugins.json', file);
    },
    list: async () => {
      const json: unknown = JSON.parse(await readFile(file, 'utf8'));
      if (typeof json !== 'object' || json === null || Object.keys(json).join() !== 'disabled') {
        throw new Error(`not a plugins.json: ${JSON.stringify(json)}`);
      }
      const names: unknown = 'disabled' in json ? json.disabled : undefined;
      if (!Array.isArray(names)) throw new Error('`disabled` is no list');
      return names.map(String).sort();
    },
  };
}

/** Name → status of the system and user packages. */
export const statuses = (
  assembly: RootsAssembly | undefined,
): Readonly<Record<string, string>> | undefined =>
  assembly &&
  Object.fromEntries(
    assembly.packages
      .filter(({ source }) => source !== 'builtin')
      .map(({ name, status }) => [name, status]),
  );
