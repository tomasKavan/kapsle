/** The `dali` driver on a fake context, for the tests of this package; not exported. */
import { driverKit } from '@kapsle/driver-kit';
import type { LineTransportConfig } from '@kapsle/line-kit';
import { FakeLineTransport } from '@kapsle/line-kit/testing';
import type { ModbusTransportConfig } from '@kapsle/modbus-kit';
import { FakeModbusTransport } from '@kapsle/modbus-kit/testing';
import {
  address,
  createKit,
  driverId,
  millis,
  tail,
  Values,
  type ModuleDescriptor,
  type ModuleInstance,
  type Request,
  type Response,
  type ValueType,
} from '@kapsle/module-sdk';
import {
  fakeContext,
  FakeKv,
  FakePluginRegistry,
  type FakeContext,
} from '@kapsle/module-sdk/testing';

import { DALI_COMMISSIONING } from '../dali-commissioning.js';
import type { DaliConfig, DaliTransportConfig } from '../dali-config.js';
import type { DaliController } from '../dali-controller.js';
import type { DaliDeps } from '../dali-deps.js';
import { DaliGear } from '../dali-gear.js';
import { DaliGroup } from '../dali-group.js';
import { createDaliPlugin } from '../dali-plugin.js';
import { DALI_RAW } from '../dali-raw.js';
import type { FakeDaliController } from './fake-dali-controller.js';
import { FakeDaliControllerFactory } from './fake-dali-controller-factory.js';

export const SERIAL: Extract<LineTransportConfig, { kind: 'serial' }> = {
  kind: 'serial',
  path: '/dev/ttyUSB0',
  baudRate: 19_200,
};
export const LINE: Extract<DaliTransportConfig, { kind: 'line' }> = { kind: 'line', line: SERIAL };
export const MODBUS: Extract<DaliTransportConfig, { kind: 'modbus' }> = {
  kind: 'modbus',
  modbus: { kind: 'modbus-tcp', host: '10.0.0.5', port: 502 },
};

/** The fake factory, with a config of its own, and a record of the `deps` of `create`. */
export class RigFactory extends FakeDaliControllerFactory {
  override readonly acceptsTransport: readonly ('line' | 'modbus')[];
  // A timestamp: what `create` gets differs from the wire form, so decoding shows.
  override readonly config: ValueType<unknown> = Values.struct({
    since: Values.optional(Values.timestamp()),
  });
  readonly deps: unknown[] = [];

  constructor(
    buses: Record<number, FakeDaliController>,
    accepts: readonly ('line' | 'modbus')[] = ['line', 'modbus'],
  ) {
    super(buses);
    this.acceptsTransport = accepts;
  }

  override create(
    transport: unknown,
    config: unknown,
    deps?: unknown,
  ): ReadonlyMap<number, DaliController> {
    this.deps.push(deps);
    return super.create(transport, config);
  }
}

/** The descriptor of the driver, on the kit `main` hands a driver plugin. */
export async function daliDescriptor(deps?: DaliDeps): Promise<ModuleDescriptor<DaliConfig>> {
  return createDaliPlugin(deps)(
    createKit<{ readonly driverKit: typeof driverKit }>('driver', {
      hostKits: { driver: { driverKit, modbus: {}, line: {} }, api: { ws: {} } },
      plugins: new FakePluginRegistry(),
    }),
  );
}

export interface RigOptions {
  readonly factory: FakeDaliControllerFactory;
  /** Wire form; a serial line by default. */
  readonly transport?: unknown;
  /** `ctrl`; the factory's id without a config by default. */
  readonly ctrl?: { readonly use: string; readonly config?: unknown };
  readonly start?: Date;
  /** The kv-store the driver links as `kv`; an empty one by default. */
  readonly kv?: FakeKv;
}

export interface Rig {
  readonly ctx: FakeContext;
  readonly kv: FakeKv;
  readonly driver: ModuleInstance<DaliConfig>;
  /** What `createLineTransport` was called with, and returned. */
  readonly lines: readonly {
    readonly config: LineTransportConfig;
    readonly deps: unknown;
    readonly transport: FakeLineTransport;
  }[];
  readonly modbus: readonly {
    readonly config: ModbusTransportConfig;
    readonly ctx: unknown;
    readonly transport: FakeModbusTransport;
  }[];
  configure(): Promise<void>;
  get(name: string): Promise<Response>;
  call(name: string, payload?: Request['payload']): Promise<Response>;
  set(name: string, payload: Request['payload']): Promise<Response>;
  /** Lets what is due now settle; no time passes. */
  settle(): Promise<void>;
  /** The values emitted at `name`, in order. */
  emitted(name: string): readonly unknown[];
}

/** A driver not yet configured, over fake transports. */
export async function daliRig(options: RigOptions): Promise<Rig> {
  const id = driverId('DALI1');
  // Frozen as the daemon's context is (`main`, `bootstrap.ts`).
  const ctx = Object.freeze(
    fakeContext({ id, type: 'dali', ...(options.start && { start: options.start }) }),
  );
  ctx.plugins.add('device', DALI_RAW.kind, DALI_RAW);
  ctx.plugins.add('device', DaliGear.kind, DaliGear);
  ctx.plugins.add('device', DaliGroup.kind, DaliGroup);
  ctx.plugins.add('device', DALI_COMMISSIONING.kind, DALI_COMMISSIONING);
  const kv = options.kv ?? new FakeKv();
  ctx.messaging.peer(driverId('kv'), kv);
  ctx.plugins.add('dali-controller', options.factory.ctrlKind, options.factory);

  const lines: Rig['lines'][number][] = [];
  const modbus: Rig['modbus'][number][] = [];
  const descriptor = await daliDescriptor({
    createLineTransport: (config, deps) => {
      const transport = new FakeLineTransport({ clock: ctx.clock });
      lines.push({ config, deps, transport });
      return transport;
    },
    createModbusTransport: (config, instance) => {
      const transport = new FakeModbusTransport({ clock: ctx.clock, calendar: ctx.calendar });
      modbus.push({ config, ctx: instance, transport });
      return transport;
    },
  });
  const driver = descriptor.createInstance(ctx);
  const config = descriptor.config.codec.decode(
    Values.json().codec.encode({
      ctrl: options.ctrl ?? { use: options.factory.ctrlKind },
      transport: options.transport ?? LINE,
    }),
  );

  const at = (name: string) => address(id, tail(name));
  const ask = (method: Request['method'], name: string, payload?: Request['payload']) =>
    ctx.messaging.request({
      address: at(name),
      method,
      ...(payload !== undefined && { payload }),
    });

  return {
    ctx,
    kv,
    driver,
    lines,
    modbus,
    configure: () => driver.configure(config),
    get: (name) => ask('GET', name),
    call: (name, payload) => ask('CALL', name, payload),
    set: (name, payload) => ask('SET', name, payload),
    settle: () => ctx.clock.advance(millis(0)),
    emitted: (name) =>
      ctx.messaging.events
        .filter((event) => event.address === at(name))
        .map((event) => event.value),
  };
}

/** `daliRig`, configured and started. */
export async function startedRig(options: RigOptions): Promise<Rig> {
  const rig = await daliRig(options);
  await rig.configure();
  await rig.driver.start();
  return rig;
}
