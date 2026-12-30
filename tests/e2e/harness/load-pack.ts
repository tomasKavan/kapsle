/**
 * Run by plain `node`, not by vitest: no source alias, so a plugin of the system root reaches only
 * what is installed there. This file itself resolves the host's packages from their `dist/`.
 *
 * `node load-pack.ts <built-in root> <system root> <package>`: assembles the two roots, resolves
 * every contribution of the package and prints a `LoadedPack` as JSON.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { driverKit } from '@kapsle/driver-kit';
import { loadDefinition } from '@kapsle/hw-definitions';
import { createHwModbusKit, createModbusTransport } from '@kapsle/modbus-kit';
import { assembleManifest, createPluginRegistry } from '@kapsle/module-sdk';

export interface LoadedPack {
  readonly status: string;
  readonly detail?: string;
  readonly plugins: readonly {
    readonly kind: string;
    readonly id: string;
    /** `ok`, or why `resolve` rejected. */
    readonly result: string;
    readonly createsInstances: boolean;
  }[];
}

interface Manifest {
  readonly kapsle: { readonly contributes: readonly { kind: string; id: string }[] };
}
const isManifest = (value: unknown): value is Manifest =>
  typeof value === 'object' && value !== null && 'kapsle' in value;

const [builtInRoot, systemRoot, name] = process.argv.slice(2);
if (builtInRoot === undefined || systemRoot === undefined || name === undefined) {
  throw new Error('usage: load-pack.ts <built-in root> <system root> <package>');
}

const { manifest, packages } = await assembleManifest({
  roots: [
    { source: 'builtin', path: builtInRoot },
    { source: 'system', path: systemRoot },
  ],
  disabled: [],
  kapsleVersion: '1.4.0',
});
const found = packages.find((pkg) => pkg.name === name);
if (found === undefined) throw new Error(`${name} is not in the roots`);

const registry = createPluginRegistry(manifest, {
  driver: {
    driverKit,
    modbus: { createModbusTransport, createHwModbusKit, loadDefinition },
    line: {},
  },
  api: { ws: {} },
});

const json: unknown = JSON.parse(await readFile(path.join(found.root, 'package.json'), 'utf8'));
if (!isManifest(json)) throw new Error('not the manifest');

const plugins: LoadedPack['plugins'][number][] = [];
for (const { kind, id } of json.kapsle.contributes) {
  try {
    const plugin = await registry.resolve<object>(kind, id);
    const createsInstances = typeof Reflect.get(plugin, 'createInstance') === 'function';
    plugins.push({ kind, id, result: 'ok', createsInstances });
  } catch (error) {
    plugins.push({ kind, id, result: String(error), createsInstances: false });
  }
}

const loaded: LoadedPack = {
  status: found.status,
  ...(found.status === 'active' ? {} : { detail: found.detail }),
  plugins,
};
process.stdout.write(JSON.stringify(loaded));
