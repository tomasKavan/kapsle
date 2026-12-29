/**
 * The driver over a `FakeModbusTransport` and a temp `configDir`, with fixture definitions, device
 * types and a fixture handshake (15 §11). The test registers `dispose`.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';

import { driverKit } from '@kapsle/driver-kit';
import { createHwModbusKit, createModbusTransport, type ModbusHandshake } from '@kapsle/modbus-kit';
import { FakeModbusTransport, type FakeUnit } from '@kapsle/modbus-kit/testing';
import {
  address,
  createKit,
  driverId,
  millis,
  tail,
  type Method,
  type ModuleDescriptor,
  type ModuleInstance,
  type Response,
  type Value,
} from '@kapsle/module-sdk';
import { fakeContext, type FakeContext } from '@kapsle/module-sdk/testing';

import type { ModbusIoConfig } from '../modbus-io-config.js';
import { createModbusIoPlugin, modbusIoPlugin } from '../modbus-io-plugin.js';

const { device, channel, polled, Values } = createKit('device');

const flag = device('acme.flag', { '@': channel(Values.bool(), { subscribe: true }) });
const temp = device('sensor.temp', {
  '@': polled({ value: Values.float32() }, { subscribe: true }),
});
/** Stands in for the type of `@kapsle/unipi`: only its kind matters to the driver (15 §5). */
const watchdog = device('unipi.sectionWatchdog', { enabled: channel(Values.bool()) });

interface TypeInfoModule {
  readonly typeInfoDevice: (kit: unknown) => object;
}
const isTypeInfoModule = (value: unknown): value is TypeInfoModule =>
  typeof value === 'object' && value !== null && 'typeInfoDevice' in value;

/**
 * The registered `modbus-kit.typeInfo` type (12 §11.4). `modbus-kit` contributes it in its manifest
 * and does not export it, so its source is loaded: `driver-kit` takes only that one object.
 */
async function typeInfoType(): Promise<object> {
  const source = new URL(
    '../../../modbus-kit/src/hw-modbus-kit/type-info-device.ts',
    import.meta.url,
  );
  const loaded: unknown = await import(source.href);
  if (!isTypeInfoModule(loaded)) throw new Error('no typeInfoDevice');
  return loaded.typeInfoDevice(createKit('device'));
}

export const idOf = (name: string): string => `custom/modbus/acme/${name}`;

/** A bool in bit `bitOffset` of a holding register. */
export function bit(addr: number, bitOffset = 0): Readonly<Record<string, unknown>> {
  return { holdingReg: { addr: addr, encoding: 'bool', bitOffset: bitOffset } };
}

/** A definition as written to a file. */
export type DefinitionFile = Readonly<Record<string, unknown>> & { readonly id: string };

export type BlockType = 'holdingReg' | 'inputReg' | 'coil' | 'discreteInput';

export interface Block {
  readonly id: string;
  readonly type: BlockType;
  readonly start: number;
  readonly count: number;
  readonly rate: string;
}

export function block(
  id: string,
  type: BlockType,
  start: number,
  count: number,
  rate = 'fast',
): Block {
  return { id: id, type: type, start: start, count: count, rate: rate };
}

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
    blocks: [block('io', 'holdingReg', 100, 1)],
    features: [{ kind: 'acme.flag', count: 1, value: bit(100) }],
    ...changes,
  };
}

/** One handshake attempt; `at` is on the clock. */
export interface Attempt {
  readonly unit: number;
  readonly at: number;
  /** The bus figures had been logged when the attempt was made. */
  readonly afterFigures: boolean;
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
  writeDefinition(file: DefinitionFile): Promise<void>;
  /** Makes the file that of an `hw-definition` plugin of its id. */
  addPlugin(file: DefinitionFile): Promise<void>;
  configure(config: ModbusIoConfig): Promise<void>;
  /** `configure()` then `start()`, as `main` runs a driver. */
  run(config: ModbusIoConfig): Promise<void>;
  stop(): Promise<void>;
  /** Moves the clock and lets what woke up finish. */
  advance(ms: number): Promise<void>;
  request(verb: Method, at: string, payload?: Value): Promise<Response>;
  /** The body of a `GET`, or `{ error }` with its kind. */
  get(at: string): Promise<Value | { error: string }>;
  dispose(): Promise<void>;
}

function hostKit(factory: typeof createModbusTransport) {
  return createKit('driver', {
    hostKits: {
      driver: {
        driverKit,
        modbus: { createModbusTransport: factory, createHwModbusKit },
        line: {},
      },
      api: { ws: {} },
    },
  });
}

/** The descriptor over this transport factory, as `main` loads it. */
export async function descriptor(
  factory: typeof createModbusTransport = createModbusTransport,
): Promise<ModuleDescriptor<ModbusIoConfig>> {
  return createModbusIoPlugin({ createModbusTransport: factory })(hostKit(factory));
}

/** The descriptor of the manifest entry: nothing is replaced. */
export async function manifestDescriptor(): Promise<ModuleDescriptor<ModbusIoConfig>> {
  return modbusIoPlugin(hostKit(createModbusTransport));
}

/** The fields of each `info` entry that has the bus figures (15 §5). */
export function figures(ctx: FakeContext): readonly Readonly<Record<string, unknown>>[] {
  return ctx.log.entries
    .filter(({ level, fields }) => level === 'info' && 'cycleTimeMs' in fields)
    .map(({ fields }) => fields);
}

export const warnings = (ctx: FakeContext): number =>
  ctx.log.entries.filter(({ level }) => level === 'warn').length;

export async function boot(): Promise<Rig> {
  const configDir = await mkdtemp(join(tmpdir(), 'modbus-io-'));
  const ctx = fakeContext({ configDir });
  const attempts: Attempt[] = [];
  // Passes a unit whose register 1001 holds the `di` of the census.
  const handshake: ModbusHandshake = {
    name: 'acme.census',
    run: async (tx, unitId, def) => {
      attempts.push({ unit: unitId, at: ctx.clock.now(), afterFigures: figures(ctx).length > 0 });
      const read = await tx.readHoldingRegisters({ unitId, address: 1001, count: 1 });
      if (!read.ok) return { ok: false, reason: 'timeout', detail: read.kind };
      return read.result[0] === def.census?.di
        ? { ok: true }
        : { ok: false, reason: 'census-mismatch', detail: 'di' };
    },
  };
  for (const type of [flag, temp, watchdog]) ctx.plugins.add('device', type.kind, type);
  ctx.plugins.add('device', 'modbus-kit.typeInfo', await typeInfoType());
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
  const factory: typeof createModbusTransport = (config) => {
    transports.push(config);
    return tx;
  };

  let instance: ModuleInstance<ModbusIoConfig> | undefined;
  let stopped = false;

  const configure = async (config: ModbusIoConfig): Promise<void> => {
    instance = (await descriptor(factory)).createInstance(ctx);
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
  const write = async (path: string, file: DefinitionFile): Promise<void> => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(file));
  };

  return {
    ctx,
    configDir,
    tx,
    transports,
    opened: () => opened,
    closed: () => closed,
    attempts,
    writeDefinition: (file) => write(join(configDir, 'hw_definitions', `${file.id}.yaml`), file),
    addPlugin: async (file) => {
      const root = join(configDir, 'package');
      const path = `./definitions/${file.id}.yaml`;
      await write(join(root, path), file);
      ctx.plugins.add(
        'hw-definition',
        file.id,
        { meta: { label: { en: file.id } }, file: path },
        { forms: {}, package: '@acme/kapsle-box', version: '1.0.0', root },
      );
    },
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
  return tx.unit(id, { holdingRegisters: { 100: 1, 1001: 4 }, coils: {} });
}

export type Transport = ModbusIoConfig['transport'];

export const RTU = {
  kind: 'modbus-rtu',
  path: '/dev/ttyNS0',
  baudRate: 19200,
  parity: 'none',
} as const;

/** A line of these units, each with the definition of that name. */
export function line(
  units: readonly (readonly [unit: number, name: string])[],
  changes: Partial<ModbusIoConfig> = {},
): ModbusIoConfig {
  return {
    transport: RTU,
    devices: units.map(([unit, name]) => ({ unit, definition: idOf(name) })),
    ...changes,
  };
}
