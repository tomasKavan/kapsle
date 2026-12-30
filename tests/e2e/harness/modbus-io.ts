/** The `modbus-io` driver on a simulated line, with the plugins of given packages (15 §11). */
import { readFileSync } from 'node:fs';

import { modbusIoPlugin, type ModbusIoConfig } from '@kapsle/driver-modbus-io';
import { driverKit } from '@kapsle/driver-kit';
import { hwDefinitionKind } from '@kapsle/hw-definitions';
import {
  binderKind,
  createHwModbusKit,
  createModbusTransport,
  handshakeKind,
} from '@kapsle/modbus-kit';
import {
  address,
  createKit,
  driverId,
  tail,
  type Method,
  type Response,
  type Value,
} from '@kapsle/module-sdk';
import type { FakeContext } from '@kapsle/module-sdk/testing';
import { expect, onTestFinished, vi } from 'vitest';

import { RunningClock } from './modbus-kit.js';

const WAIT = { timeout: 20_000, interval: 50 };

interface Manifest {
  readonly name: string;
  readonly kapsle: {
    readonly contributes: readonly {
      readonly kind: string;
      readonly id: string;
      readonly path: string;
      readonly export: string;
    }[];
  };
}
const isManifest = (value: unknown): value is Manifest =>
  typeof value === 'object' && value !== null && 'kapsle' in value;

type Factory = (kit: unknown) => unknown;
const isFactory = (value: unknown): value is Factory => typeof value === 'function';

const KITS: Readonly<Record<string, () => unknown>> = {
  device: () => createKit('device'),
  'hw-definition': () => createKit('hw-definition', { definition: hwDefinitionKind }),
  'modbus-binder': () => createKit('modbus-binder', { definition: binderKind }),
  'modbus-handshake': () => createKit('modbus-handshake', { definition: handshakeKind }),
};

/**
 * Adds to `ctx.plugins` what the manifest of the package at `root` contributes.
 *
 * @param load the module of one contribution
 * @param only the ids to take; all without it
 */
export async function contribute(
  ctx: FakeContext,
  root: URL,
  load: (path: string) => Promise<unknown>,
  only: (id: string) => boolean = () => true,
): Promise<void> {
  const manifest: unknown = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  if (!isManifest(manifest)) throw new Error(`no manifest in ${root.pathname}`);
  for (const { kind, id, path, export: name } of manifest.kapsle.contributes) {
    if (!only(id)) continue;
    const loaded = await load(path);
    const factory: unknown = Reflect.get(Object(loaded), name);
    const kit = KITS[kind];
    if (kit === undefined || !isFactory(factory)) throw new Error(`no factory ${name}`);
    const plugin = await factory(kit());
    if (typeof plugin !== 'object' || plugin === null) throw new Error(`no plugin ${id}`);
    ctx.plugins.add(kind, id, plugin, {
      forms: {},
      package: manifest.name,
      version: '0.0.0',
      root: decodeURIComponent(root.pathname),
    });
  }
}

const MODBUS_KIT = new URL('../../../packages/modbus-kit/', import.meta.url);

/** Loads the module of a `./dist/` path of a manifest from the source of the package at `root`. */
export function fromSource(root: URL): (path: string) => Promise<unknown> {
  return (path) => import(new URL(path.replace(/^\.\/dist\/(.*)\.js$/, 'src/$1.ts'), root).href);
}

/** The API side of a started driver. */
export interface StartedModbusIo {
  readonly request: (verb: Method, at: string, payload?: Value) => Promise<Response>;
  /** Waits until a `GET` answers `body`: a unit needs its handshake and a scan. */
  readonly reads: (at: string, body: unknown) => Promise<void>;
}

/** Configures and starts the driver as `main` runs it, over the real transport. */
export async function startModbusIo(
  base: FakeContext,
  config: ModbusIoConfig,
): Promise<StartedModbusIo> {
  // The device type of `<unit>.typeInfo` (12 §11.4).
  const isTypeInfo = (id: string) => id === 'modbus-kit.typeInfo';
  await contribute(base, MODBUS_KIT, fromSource(MODBUS_KIT), isTypeInfo);
  const clock = new RunningClock();
  // So that a deadline of a request means the same to the engine.
  await base.clock.advance(clock.now());
  const kit = createKit('driver', {
    hostKits: {
      driver: { driverKit, modbus: { createModbusTransport, createHwModbusKit }, line: {} },
      api: { ws: {} },
    },
    plugins: base.plugins,
  });
  const driver = (await modbusIoPlugin(kit)).createInstance({ ...base, clock });
  await driver.configure(config);
  onTestFinished(() => driver.stop());
  await driver.start();

  const request = (verb: Method, at: string, payload?: Value) =>
    base.messaging.request({
      address: address(driverId('self'), tail(at)),
      method: verb,
      ...(payload === undefined ? {} : { payload }),
    });
  const reads = (at: string, body: unknown): Promise<void> =>
    vi.waitFor(async () => {
      expect(await request('GET', at), `GET ${at}`).toMatchObject({ ok: true, body });
    }, WAIT);
  return { request, reads };
}
