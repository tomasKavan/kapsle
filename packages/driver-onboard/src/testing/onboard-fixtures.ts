/**
 * The driver over a `FakeModbusTransport` and a temp `configDir`, with fixture definitions, device
 * types and a fixture handshake (14 §10). The test registers `dispose`.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';

import { driverKit } from '@kapsle/driver-kit';
import { loadDefinition } from '@kapsle/hw-definitions';
import { createHwModbusKit, type ModbusHandshake, type ModbusLib } from '@kapsle/modbus-kit';
import { FakeModbusTransport, type FakeUnit } from '@kapsle/modbus-kit/testing';
import {
  address,
  createKit,
  driverId,
  millis,
  tail,
  type Method,
  type ModuleInstance,
  type Response,
  type Value,
} from '@kapsle/module-sdk';
import { fakeContext, type FakeContext } from '@kapsle/module-sdk/testing';

import type { OnboardConfig } from '../onboard-config.js';
import type { OnboardKit } from '../onboard-kit.js';
import { createOnboardPlugin } from '../onboard-plugin.js';

const { device, channel, reading, Values } = createKit('device');

const flag = device('acme.flag', { '@': channel(Values.bool(), { subscribe: true }) });

/** Stands in for the plugin of 12 §11.4, which `modbus-kit` does not export. */
const typeInfo = device('modbus-kit.typeInfo', {
  '@': reading(
    Values.struct({
      definition: Values.string(),
      vendor: Values.string(),
      device: Values.string(),
      name: Values.string(),
    }),
  ),
});

export const idOf = (name: string): string => `custom/modbus/acme/${name}`;

const bool = (addr: number) => ({ holdingReg: { addr, encoding: 'bool', bitOffset: 0 } });

/** A definition as written to a file. */
export type DefinitionFile = Readonly<Record<string, unknown>> & { readonly id: string };

/** A definition file with one flag at holding 100. JSON is YAML. */
export function definition(
  name: string,
  changes: Readonly<Record<string, unknown>> = {},
): DefinitionFile {
  return {
    schema: 1,
    id: idOf(name),
    transport: 'modbus',
    vendor: 'acme',
    device: name,
    name: `Acme ${name}`,
    handshake: 'acme.census',
    identifies: {},
    census: { di: 4 },
    blocks: [{ id: 'io', type: 'holdingReg', start: 100, count: 1, rate: 'fast' }],
    groups: [],
    features: [{ kind: 'acme.flag', count: 1, value: bool(100) }],
    ...changes,
  };
}

/** One flag in a block of its own per rate name, at holding 100, 101, …. */
export function ratedDefinition(name: string, rates: readonly string[]): DefinitionFile {
  return definition(name, {
    blocks: rates.map((rate, i) => ({
      id: rate,
      type: 'holdingReg',
      start: 100 + i,
      count: 1,
      rate,
    })),
    features: rates.map((_, i) => ({ kind: 'acme.flag', count: 1, value: bool(100 + i) })),
  });
}

/** One handshake attempt; `at` is on the clock. */
export interface Attempt {
  readonly unit: number;
  readonly at: number;
}

/** One call of the kit's `loadDefinition`. */
export interface Load {
  readonly id: string;
  readonly deps: Parameters<ModbusLib['loadDefinition']>[1];
}

export interface Rig {
  readonly ctx: FakeContext;
  readonly configDir: string;
  readonly tx: FakeModbusTransport;
  /** The configs `createModbusTransport` was asked for. */
  readonly transports: readonly unknown[];
  readonly opened: () => number;
  readonly closed: () => number;
  readonly attempts: readonly Attempt[];
  readonly loads: readonly Load[];
  writeDefinition(file: DefinitionFile): Promise<void>;
  writeAutogen(text: string): Promise<void>;
  /** `configure()` then `start()`, as `main` runs a driver. */
  run(config: OnboardConfig): Promise<void>;
  configure(config: OnboardConfig): Promise<void>;
  stop(): Promise<void>;
  /** Moves the clock and lets what woke up finish. */
  advance(ms: number): Promise<void>;
  request(verb: Method, at: string, payload?: Value): Promise<Response>;
  /** The body of a `GET`, or `{ error }` with its kind. */
  get(at: string): Promise<Value | { error: string }>;
  dispose(): Promise<void>;
}

export async function boot(): Promise<Rig> {
  const configDir = await mkdtemp(join(tmpdir(), 'onboard-'));
  const ctx = fakeContext({ configDir });
  const attempts: Attempt[] = [];
  // Passes a unit whose register 1001 holds the `di` of the census.
  const handshake: ModbusHandshake = {
    name: 'acme.census',
    run: async (tx, unitId, def) => {
      attempts.push({ unit: unitId, at: ctx.clock.now() });
      const read = await tx.readHoldingRegisters({ unitId, address: 1001, count: 1 });
      if (!read.ok) return { ok: false, reason: 'timeout', detail: read.kind };
      return read.result[0] === def.census?.di
        ? { ok: true }
        : { ok: false, reason: 'census-mismatch', detail: 'di' };
    },
  };
  ctx.plugins.add('device', flag.kind, flag);
  ctx.plugins.add('device', typeInfo.kind, typeInfo);
  ctx.plugins.add('modbus-handshake', handshake.name, handshake);

  const tx = new FakeModbusTransport({
    clock: ctx.clock,
    calendar: ctx.calendar,
    maxFailures: 100,
  });
  let opened = 0;
  let closed = 0;
  tx.open = () => {
    opened += 1;
    return Promise.resolve();
  };
  tx.close = () => {
    closed += 1;
    return Promise.resolve();
  };
  const transports: unknown[] = [];
  const createModbusTransport: ModbusLib['createModbusTransport'] = (config) => {
    transports.push(config);
    return tx;
  };

  const loads: Load[] = [];
  const modbus: ModbusLib = {
    createModbusTransport,
    createHwModbusKit,
    loadDefinition: (id, deps) => {
      loads.push({ id, deps });
      return loadDefinition(id, deps);
    },
  };

  const kit = createKit<OnboardKit>('driver', {
    hostKits: {
      driver: { driverKit, modbus, line: {} },
      api: { ws: {} },
    },
    plugins: ctx.plugins,
  });
  let instance: ModuleInstance<OnboardConfig> | undefined;
  let stopped = false;

  const configure = async (config: OnboardConfig): Promise<void> => {
    const plugin = await createOnboardPlugin({ createModbusTransport })(kit);
    instance = plugin.createInstance(ctx);
    await instance.configure(config);
  };
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    await instance?.stop();
  };
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i += 1) await setImmediate();
  };
  const request = (verb: Method, at: string, payload?: Value): Promise<Response> =>
    ctx.messaging.request({
      address: address(driverId('self'), tail(at)),
      method: verb,
      ...(payload === undefined ? {} : { payload }),
    });

  return {
    ctx,
    configDir,
    tx,
    transports,
    opened: () => opened,
    closed: () => closed,
    attempts,
    loads,
    writeDefinition: async (file) => {
      const path = join(configDir, 'hw_definitions', `${file.id}.yaml`);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify(file));
    },
    writeAutogen: (text) => writeFile(join(configDir, 'autogen-onboard.yaml'), text),
    configure,
    run: async (config) => {
      await configure(config);
      await instance?.start();
      await settle();
    },
    stop,
    advance: async (ms) => {
      await ctx.clock.advance(millis(ms));
      await settle();
    },
    request,
    get: async (at) => {
      const res = await request('GET', at);
      return res.ok ? res.body : { error: res.error.kind };
    },
    dispose: async () => {
      await stop();
      await rm(configDir, { recursive: true, force: true });
    },
  };
}

/** A unit whose flag is on and whose census fits {@link definition}. */
export function addUnit(tx: FakeModbusTransport, id: number): FakeUnit {
  return tx.unit(id, { holdingRegisters: { 100: 1, 1001: 4 }, coils: { 0: true } });
}

/** A `manual` config over units 1, 2, … with these definitions. */
export function manual(
  names: readonly string[],
  rates?: Readonly<Record<string, number>>,
): OnboardConfig {
  return {
    source: 'manual',
    transport: { kind: 'modbus-tcp', host: '10.0.0.7', port: 1502 },
    devices: names.map((name, i) => ({ unit: i + 1, definition: idOf(name) })),
    ...(rates === undefined ? {} : { rates }),
  };
}
