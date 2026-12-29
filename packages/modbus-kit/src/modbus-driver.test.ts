import { readFileSync } from 'node:fs';
import { createDriverKit, driverKit } from '@kapsle/driver-kit';
import { loadDefinition } from '@kapsle/hw-definitions';
import {
  address,
  checkValue,
  createKit,
  deadlineFrom,
  driverId,
  millis,
  parseAddress,
  remote,
  tail,
  type Deadline,
  type InstanceContext,
  type Plugin,
  type Request,
  type Response,
  type Value,
} from '@kapsle/module-sdk';
import { fakeContext, FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import { createHwModbusKit } from './hw-modbus-kit/create-hw-modbus-kit.js';
import { MODBUS_EXCEPTION_KINDS } from './modbus-exception-kind.js';
import { ModbusDriver } from './modbus-driver.js';
import { modbusPlugin } from './modbus-plugin.js';
import { MODBUS_RAW } from './modbus-raw.js';
import type { ModbusTransportConfig } from './modbus-transport-config.js';
import { FakeModbusTransport } from './testing/fake-modbus-transport.js';

const RS = driverId('rs485-1');
const CONFIG: ModbusTransportConfig = { kind: 'modbus-tcp', host: '10.0.0.7', port: 502 };

const METHODS = [
  'readCoils',
  'readDiscreteInputs',
  'readHoldingRegisters',
  'readInputRegisters',
  'writeSingleCoil',
  'writeSingleRegister',
  'writeMultipleCoils',
  'writeMultipleRegisters',
  'updateRegister',
] as const;
const MUTATING = METHODS.filter((method) => !method.startsWith('read'));

type Handler = (req: Request) => Promise<Response>;

// The `address` a handler sees is the bare tail (05 §4).
function isHandlerAddress(value: string): value is Request['address'] {
  return value.length > 0;
}

/** A `ModbusDriver` over a fake engine, and a consumer linked to it that keeps its deadlines. */
function makeDriver() {
  const ctx = fakeContext({ id: RS, type: 'modbus-kit' });
  ctx.plugins.add('device', MODBUS_RAW.kind, MODBUS_RAW);
  const transport = new FakeModbusTransport({ clock: ctx.clock, calendar: ctx.calendar });
  const create = vi.fn(() => transport);
  const kit = createDriverKit(ctx);
  const driver = new ModbusDriver(ctx, kit, {
    createModbusTransport: create,
    createHwModbusKit,
    loadDefinition,
  });

  let handler: Handler | undefined;
  const register = ctx.messaging.onRequest.bind(ctx.messaging);
  ctx.messaging.onRequest = (given) => {
    handler = given;
    register(given);
  };
  const consumer = fakeContext();
  consumer.messaging.peer(RS, (req) => {
    if (handler === undefined) throw new Error('the driver registered no onRequest');
    const at: string = parseAddress(req.address).tail;
    if (!isHandlerAddress(at)) throw new Error('an empty tail');
    return handler({
      ...req,
      address: at,
      origin: { instanceId: driverId('x'), instanceType: 'driver' },
    });
  });
  const ask = (method: string, args?: Value) =>
    consumer.messaging.call(address(RS, tail(`raw.${method}`)), args);
  return { ctx, consumer, driver, kit, transport, create, ask };
}

async function startDriver() {
  const rig = makeDriver();
  await rig.driver.configure({ transport: CONFIG });
  await rig.driver.start();
  return rig;
}

describe('the `modbus-kit` driver', () => {
  it('[11 §6] binds `MODBUS_RAW` at `raw`: ten fields, no `@`', async () => {
    const { kit } = await startDriver();

    const bound = kit.find(tail('raw'));

    expect(kit.list()).toHaveLength(1);
    expect(bound?.kind).toBe('modbus-kit.raw');
    expect(Object.keys(bound?.fields ?? {}).sort()).toEqual([...METHODS, 'health'].sort());
  });

  it('[11 §6] writes are `mutates`; the nine wire methods declare the exception kinds', async () => {
    const { consumer } = await startDriver();

    const response = await consumer.messaging.introspect(RS);

    const body: unknown = response.ok ? response.body : undefined;
    const mutating = new Set<string>(MUTATING);
    for (const method of [...METHODS, 'health']) {
      const effect = mutating.has(method) ? 'mutates' : 'none';
      expect(body, method).toHaveProperty(
        ['kinds', 'modbus-kit.raw', 'fields', method, 'effect'],
        effect,
      );
    }
    for (const method of METHODS) {
      expect(MODBUS_RAW.fields[method], method).toHaveProperty(
        'errorKinds',
        MODBUS_EXCEPTION_KINDS,
      );
    }
  });

  const AT = { unitId: 3, address: 16 };
  const raw = (method: string) => address(RS, tail(`raw.${method}`));
  const { fields } = MODBUS_RAW;

  interface Forward {
    readonly method: (typeof METHODS)[number];
    readonly args: object;
    readonly result: unknown;
    readonly call: (from: InstanceContext, deadline: Deadline) => Promise<unknown>;
  }

  function forward<A extends object>(
    method: Forward['method'],
    args: A,
    result: unknown,
    call: (from: InstanceContext, args: A, deadline: Deadline) => Promise<unknown>,
  ): Forward {
    return { method, args, result, call: (from, deadline) => call(from, args, deadline) };
  }

  it.each([
    forward('readCoils', { ...AT, count: 2 }, [true, false], (from, args, deadline) =>
      remote(from, raw('readCoils'), fields.readCoils).call(args, deadline),
    ),
    forward('readDiscreteInputs', { ...AT, count: 2 }, [false, true], (from, args, deadline) =>
      remote(from, raw('readDiscreteInputs'), fields.readDiscreteInputs).call(args, deadline),
    ),
    forward('readHoldingRegisters', { ...AT, count: 2 }, [11, 22], (from, args, deadline) =>
      remote(from, raw('readHoldingRegisters'), fields.readHoldingRegisters).call(args, deadline),
    ),
    forward('readInputRegisters', { ...AT, count: 2 }, [33, 44], (from, args, deadline) =>
      remote(from, raw('readInputRegisters'), fields.readInputRegisters).call(args, deadline),
    ),
    forward('writeSingleCoil', { ...AT, value: true }, true, (from, args, deadline) =>
      remote(from, raw('writeSingleCoil'), fields.writeSingleCoil).call(args, deadline),
    ),
    forward('writeSingleRegister', { ...AT, value: 7 }, 7, (from, args, deadline) =>
      remote(from, raw('writeSingleRegister'), fields.writeSingleRegister).call(args, deadline),
    ),
    forward('writeMultipleCoils', { ...AT, values: [true] }, undefined, (from, args, deadline) =>
      remote(from, raw('writeMultipleCoils'), fields.writeMultipleCoils).call(args, deadline),
    ),
    forward('writeMultipleRegisters', { ...AT, values: [1] }, undefined, (from, args, deadline) =>
      remote(from, raw('writeMultipleRegisters'), fields.writeMultipleRegisters).call(
        args,
        deadline,
      ),
    ),
    forward('updateRegister', { ...AT, mask: 1, value: 5 }, 5, (from, args, deadline) =>
      remote(from, raw('updateRegister'), fields.updateRegister).call(args, deadline),
    ),
  ])(
    '[11 §6] `$method` forwards to the engine, args and deadline; the outcome is the answer',
    async ({ method, args, result, call }) => {
      const { consumer, transport } = await startDriver();
      const engine = vi.fn(() => Promise.resolve<unknown>({ ok: true, result }));
      Object.assign(transport, { [method]: engine });
      const deadline = deadlineFrom(consumer.clock, millis(321));

      expect(await call(consumer, deadline)).toEqual({ ok: true, result });
      expect(engine).toHaveBeenCalledExactlyOnceWith({ ...args, deadline });

      const failure = {
        ok: false,
        kind: 'domain-error',
        domainErrorKind: 'slave-device-busy',
        detail: 'busy',
        info: { code: 6 },
      };
      engine.mockResolvedValue(failure);
      expect(await call(consumer, deadline)).toEqual(failure);
    },
  );

  /** A driver whose unit 3 has answered and whose unit 4 has not. */
  async function askedUnits() {
    const rig = await startDriver();
    rig.transport.unit(3, { holdingRegisters: { 0: 1 } });
    await rig.transport.readHoldingRegisters({ unitId: 3, address: 0, count: 1 });
    await rig.transport.readHoldingRegisters({ unitId: 4, address: 0, count: 1 });
    return rig;
  }

  it('[11 §6] `health` with `unitId` is the unit', async () => {
    const { ctx, consumer } = await askedUnits();

    const health = remote(consumer, address(RS, tail('raw.health')), MODBUS_RAW.fields.health);

    expect(await health.call({ unitId: 3 })).toEqual({
      ok: true,
      result: { state: 'online', consecutiveFailures: 0, lastSuccessAt: ctx.calendar.now() },
    });
  });

  it('[11 §6] `health {}` is the whole line', async () => {
    const { ask } = await askedUnits();

    const line = await ask('health', {});

    expect(line.ok && MODBUS_RAW.fields.health.resultCodec.decode(line.body)).toMatchObject({
      state: 'degraded',
    });
  });

  it('[11 §6] `health` without a payload answers `bad-payload`', async () => {
    const { ask } = await startDriver();

    const response = await ask('health');

    expect(response).toMatchObject({ ok: false, error: { kind: 'bad-payload' } });
  });

  it('[11 §6] a `lastSuccessAt` of `null` is absent', async () => {
    const { ask } = await startDriver();

    const unit = await ask('health', { unitId: 3 });

    expect(unit.ok && unit.body).toStrictEqual({ state: 'unknown', consecutiveFailures: 0 });
  });

  it.each([
    { by: 'codec', method: 'readCoils', args: { unitId: 1, address: 70_000, count: 1 } },
    { by: 'codec', method: 'writeSingleRegister', args: { unitId: 1, address: 0, value: 65_536 } },
    { by: 'engine', method: 'readHoldingRegisters', args: { unitId: 1, address: 0, count: 126 } },
    { by: 'engine', method: 'readCoils', args: { unitId: 256, address: 0, count: 1 } },
    { by: 'engine', method: 'writeMultipleRegisters', args: { unitId: 1, address: 0, values: [] } },
  ])(
    '[11 §9] a `CALL` of `$method` outside the limits (by $by) answers `bad-payload`',
    async ({ method, args }) => {
      const { ask } = await startDriver();

      const response = await ask(method, args);

      expect(response).toMatchObject({ ok: false, error: { kind: 'bad-payload' } });
    },
  );

  it('[11 §6] `configure()` opens the transport of the config, `stop()` closes it', async () => {
    const { ctx, driver, transport, create } = makeDriver();
    const open = vi.spyOn(transport, 'open');
    const close = vi.spyOn(transport, 'close');

    await driver.configure({ transport: CONFIG });

    expect(create).toHaveBeenCalledExactlyOnceWith(CONFIG, ctx);
    expect(open).toHaveBeenCalledOnce();
    await driver.start();
    await driver.drain();
    expect(close).not.toHaveBeenCalled();

    await driver.stop();

    expect(close).toHaveBeenCalledOnce();
  });
});

function descriptor() {
  const kit = createKit<{ readonly driverKit: typeof driverKit }>('driver', {
    hostKits: { driver: { driverKit, modbus: {}, line: {} }, api: { ws: {} } },
    plugins: new FakePluginRegistry(),
  });
  return modbusPlugin(kit);
}

const TCP = { kind: 'modbus-tcp', host: '10.0.0.7', port: 502 } as const;
const RTU = { kind: 'modbus-rtu', path: '/dev/ttyNS0', baudRate: 19_200 } as const;
const RELAY = { kind: 'modbus-relay', driverId: RS } as const;

describe('the descriptor of the `modbus-kit` driver', () => {
  const tuned = { timeoutMs: 1, maxFailures: 1, probeMs: 1 };

  it.each([
    TCP,
    { ...TCP, ...tuned },
    RTU,
    { ...RTU, ...tuned, dataBits: 7, stopBits: 2, parity: 'even' },
    RELAY,
    { kind: 'modbus-remote', url: 'wss://plc1/api', driverId: 'rs485-1' },
    { kind: 'modbus-remote', url: 'wss://plc1/api', driverId: 'rs485-1', timeoutMs: 100 },
  ])('[11 §4] accepts the transport %j', async (transport) => {
    const { config } = await descriptor();

    expect(checkValue(config.schema, { transport }, { limits: 'binding' })).toEqual([]);
    expect(config.codec.decode({ transport })).toEqual({ transport });
  });

  it.each([
    { kind: 'modbus-udp', host: 'h', port: 502 },
    { kind: 'modbus-tcp', port: 502 },
    { kind: 'modbus-rtu', path: '/dev/ttyNS0' },
    { kind: 'modbus-relay' },
    { ...TCP, timeoutMs: 0 },
    { ...TCP, maxFailures: 0 },
    { ...TCP, probeMs: 0 },
    { ...RTU, timeoutMs: 0 },
    { ...RTU, maxFailures: 0 },
    { ...RTU, probeMs: 0 },
    { ...RTU, dataBits: 9 },
  ])('[11 §4] rejects the transport %j', async (transport) => {
    const { config } = await descriptor();

    expect(checkValue(config.schema, { transport }, { limits: 'binding' })).not.toEqual([]);
  });

  it('[11 §6] `isConfigEqual` compares `transport`', async () => {
    const made = await descriptor();
    const equal = (b: ModbusTransportConfig) =>
      made.isConfigEqual({ transport: TCP }, { transport: b });

    expect(equal({ ...TCP })).toBe(true);
    expect(equal({ ...TCP, port: 503 })).toBe(false);
    expect(equal(RTU)).toBe(false);
  });

  it('[11 §4] declares the link to the `driverId` of `modbus-relay`, none for a wire', async () => {
    const made = await descriptor();
    const links = (transport: ModbusTransportConfig) =>
      made.declaredLinks?.({ transport }).drivers ?? [];

    expect(links(RELAY)).toEqual([RS]);
    expect(links(TCP)).toEqual([]);
    expect(links(RTU)).toEqual([]);
  });

  it('[02 §9] declares `serial:<path>` or `tcp:<host>:<port>`, none for a relay', async () => {
    const made = await descriptor();
    const resources = (transport: ModbusTransportConfig) =>
      made.declaredResources?.({ transport }) ?? [];

    expect(resources(RTU)).toEqual(['serial:/dev/ttyNS0']);
    expect(resources(TCP)).toEqual(['tcp:10.0.0.7:502']);
    expect(resources(RELAY)).toEqual([]);
  });
});

interface Contribution {
  readonly kind: string;
  readonly id: string;
  readonly path: string;
  readonly export: string;
}

function isManifest(x: unknown): x is { kapsle: { contributes: readonly Contribution[] } } {
  return typeof x === 'object' && x !== null && 'kapsle' in x;
}

function isFactory(x: unknown): x is Plugin<object> {
  return typeof x === 'function';
}

describe('the package manifest', () => {
  it.each([
    { kind: 'driver', id: 'modbus-kit' },
    { kind: 'device', id: 'modbus-kit.raw' },
  ])('[11 §6] contributes the $kind `$id`', async ({ kind, id }) => {
    const root = new URL('../', import.meta.url);
    const manifest: unknown = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
    if (!isManifest(manifest)) throw new Error('package.json has no kapsle block');

    const entry = manifest.kapsle.contributes.find((c) => c.kind === kind && c.id === id);

    if (entry === undefined) throw new Error(`no ${kind} ${id} in the manifest`);
    const source = entry.path.replace('./dist/', 'src/').replace(/\.js$/, '.ts');
    const loaded: unknown = await import(new URL(source, root).pathname);
    if (typeof loaded !== 'object' || loaded === null) throw new Error(`${source}: no module`);
    const factory: unknown = Reflect.get(loaded, entry.export);
    if (!isFactory(factory)) throw new Error(`${source} exports no ${entry.export}`);
    const made = await factory(
      createKit<{ readonly driverKit: typeof driverKit }>(kind === 'device' ? 'device' : 'driver', {
        hostKits: { driver: { driverKit, modbus: {}, line: {} }, api: { ws: {} } },
        plugins: new FakePluginRegistry(),
      }),
    );
    expect(made).toHaveProperty(kind === 'device' ? 'kind' : 'createInstance');
  });
});
