/**
 * The fixture modules of 02 §10.1 (`tests/fixtures/modules/`), and the way from a config to the
 * instance check and the links of 02 §7 steps 4 and 5.
 */
import { cp } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assembleManifest,
  createPluginRegistry,
  type PluginRegistry,
  type Value,
} from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';

import { checkInstances, type InstanceCheck } from '../check-instances.js';
import { linkInstances, type InstanceLinks } from '../link-instances.js';
import { mergeConfig } from '../merge-config.js';
import type { ConfigContents, ConfigFiles, DynamicContent } from '../read-config.js';
import { accepted, contentsOf } from './config-fixtures.js';

const MODULES = fileURLToPath(new URL('../../tests/fixtures/modules/', import.meta.url));

/** A registry over the fixture modules, as built-in packages. */
export async function moduleRegistry(): Promise<PluginRegistry> {
  const { manifest } = await assembleManifest({
    roots: [{ source: 'builtin', path: MODULES }],
    disabled: [],
    kapsleVersion: '1.4.0',
  });
  return createPluginRegistry(manifest, {
    driver: { driverKit: {}, modbus: {}, line: {} },
    api: { ws: {} },
  });
}

/** Copies fixture modules into a `node_modules`; `module-host` takes the name of `module-sdk`. */
export async function installModules(root: string, names: readonly string[]): Promise<void> {
  for (const name of names) {
    const target = name === 'module-host' ? '@kapsle/module-sdk' : name;
    await cp(join(MODULES, name), join(root, target), { recursive: true });
  }
}

export interface Checked {
  readonly result: InstanceCheck;
  readonly log: FakeLogger;
}

export async function checkContents(
  contents: ConfigContents,
  registry?: PluginRegistry,
): Promise<Checked> {
  const config = accepted(mergeConfig(contents));
  const log = new FakeLogger();
  const result = await checkInstances({
    config,
    registry: registry ?? (await moduleRegistry()),
    log,
  });
  return { result, log };
}

/** The check of a static content and, when given, a dynamic one. */
export function checkValues(staticContent: Value, dynamicContent?: Value): Promise<Checked> {
  const dynamic: DynamicContent =
    dynamicContent === undefined ? { state: 'off' } : { state: 'read', content: dynamicContent };
  return checkContents({ staticContent, dynamic });
}

export const checkFiles = async (files: ConfigFiles): Promise<Checked> =>
  checkContents(await contentsOf(files));

export function passed({ result }: Checked): Extract<InstanceCheck, { ok: true }> {
  if (!result.ok) throw new Error(`rejected: ${JSON.stringify(result.issues)}`);
  return result;
}

export const linksOf = (checked: Checked): InstanceLinks => linkInstances(passed(checked));

export function linked(checked: Checked): Extract<InstanceLinks, { ok: true }> {
  const result = linksOf(checked);
  if (!result.ok) throw new Error(`rejected: ${JSON.stringify(result.issues)}`);
  return result;
}
