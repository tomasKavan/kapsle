import { setImmediate } from 'node:timers/promises';

import { createDriverKit, type DriverKit } from '@kapsle/driver-kit';
import {
  type RawFeature,
  type ResolvedBlock,
  type ResolvedDefinition,
  type UnresolvedDefinition,
} from '@kapsle/hw-definitions';
import {
  address,
  createKit,
  driverId,
  millis,
  tail,
  type ChannelType,
  type MethodType,
  type Millis,
  type ReadingType,
  type DeviceType,
  type EndpointType,
  type Method,
  type OptionalEndpointType,
  type Response,
  type Value,
} from '@kapsle/module-sdk';
import { fakeContext, type FakeContext } from '@kapsle/module-sdk/testing';

import { createHwModbusKit } from '../hw-modbus-kit/create-hw-modbus-kit.js';
import type { BoundDefinition } from '../hw-modbus-kit/bound-definition.js';
import type { HwModbusKit } from '../hw-modbus-kit/hw-modbus-kit.js';
import type { RateTable } from '../hw-modbus-kit/rate-table.js';
import { typeInfoDevice } from '../hw-modbus-kit/type-info-device.js';
import { FakeModbusTransport, type ModbusCall } from './fake-modbus-transport.js';

const { device, channel, method, polled, Values } = createKit('device');

type Fields = Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>;

/** The value of a fixture union; its codec checks it. */
type Moded<V> = { readonly mode: string; readonly value: V };

/** One bool `channel`, as a relay. */
export const flag: DeviceType<{ readonly '@': ChannelType<boolean> }> = device('acme.flag', {
  '@': channel(Values.bool(), { subscribe: true }),
});

/** A polled struct reading with a `channel` sibling that is not subscribeable. */
export const input: DeviceType<{
  readonly '@': ReadingType<{
    value: boolean;
    counter: number;
    polled: { readAt: Date; stale: boolean };
  }>;
  readonly debounce: ChannelType<number>;
}> = device('acme.input', {
  '@': polled({ value: Values.bool(), counter: Values.uint32() }, { subscribe: true }),
  debounce: channel(Values.uint16()),
});

/** A `channel` that is a union over `mode`. */
export const output: DeviceType<{
  readonly '@': ChannelType<Moded<boolean> | Moded<number>>;
}> = device('acme.output', {
  '@': channel(
    Values.union('mode', {
      bool: Values.struct({ value: Values.bool() }),
      pwm: Values.struct({ value: Values.uint16() }),
    }),
    { subscribe: true },
  ),
});

/** A union whose options a channel may restrict. */
export const analog: DeviceType<{
  readonly '@': ChannelType<Moded<number>>;
}> = device('acme.analog', {
  '@': channel(
    Values.union('mode', {
      voltage: Values.struct({ value: Values.uint16() }),
      current: Values.struct({ value: Values.uint16() }),
    }),
    { subscribe: true },
  ),
});

/** A struct with a nested struct. */
export const nested: DeviceType<{
  readonly '@': ChannelType<{ a: number; b: { c: number; d: number } }>;
}> = device('acme.nested', {
  '@': channel(
    Values.struct({
      a: Values.uint16(),
      b: Values.struct({ c: Values.uint16(), d: Values.uint16() }),
    }),
    { subscribe: true },
  ),
});

/** Siblings only, as a section-wide kind. */
export const options: DeviceType<{
  readonly prescaler: ChannelType<number>;
  readonly cycle: ChannelType<number>;
}> = device('acme.options', {
  prescaler: channel(Values.uint16()),
  cycle: channel(Values.uint16()),
});

/** A `method`, which only a binder can talk to. */
export const command: DeviceType<{ readonly reset: MethodType<void> }> = device('acme.command', {
  reset: method('mutates', Values.void),
});

const TYPES: readonly DeviceType<Fields>[] = [
  flag,
  input,
  output,
  analog,
  nested,
  options,
  command,
];

export const RATE: Millis = millis(1000);
export const RATES: RateTable = { fast: RATE, slow: millis(3000) };

export function block(
  id: string,
  type: ResolvedBlock['type'],
  start: number,
  count: number,
  rate = 'fast',
): ResolvedBlock {
  return { id, type, start, count, rate };
}

export function definition(
  features: readonly RawFeature[],
  blocks: readonly ResolvedBlock[],
  changes: Partial<UnresolvedDefinition> = {},
): UnresolvedDefinition {
  return {
    id: 'custom/modbus/acme/box',
    transport: 'modbus',
    vendor: 'acme',
    device: 'box',
    name: 'Acme box',
    handshake: 'none',
    identifies: {},
    blocks,
    groups: [],
    features,
    ...changes,
  };
}

/** `def` as a driver gets it for `bindDefinition()`: from `resolveDefinition()` (12 §13). */
export async function load(
  hw: HwModbusKit,
  def: UnresolvedDefinition,
): Promise<ResolvedDefinition> {
  const result = await hw.resolveDefinition(def);
  if (!result.ok) throw new Error(`fixture rejected: ${JSON.stringify(result.issues)}`);
  return result.value;
}

interface World {
  ctx: FakeContext;
  kit: DriverKit;
  tx: FakeModbusTransport;
  hw: HwModbusKit;
}

type Bound = World & { binding: BoundDefinition };

/** A driver's side of a `HwModbusKit`: fakes, a real driver kit and the fixture device types. */
export async function boot(): Promise<World> {
  const ctx = fakeContext();
  for (const type of TYPES) ctx.plugins.add('device', type.kind, type);
  const typeInfo = await typeInfoDevice(createKit('device'));
  ctx.plugins.add('device', typeInfo.kind, typeInfo);
  const kit = createDriverKit(ctx);
  const tx = new FakeModbusTransport({
    clock: ctx.clock,
    calendar: ctx.calendar,
    maxFailures: 10,
  });
  const { clock, calendar, log, plugins } = ctx;
  const hw = createHwModbusKit(kit, tx, { clock, calendar, log, plugins });
  return { ctx, kit, tx, hw };
}

/** Adds the plugins of one case, beside those of `boot()`. */
type Plugins = (ctx: FakeContext) => void;

/**
 * Unit 1 with `def` bound and attached, not yet `markReady()`. `seed` fills the unit's memory
 * before anything reads it.
 */
export async function bound(
  def: UnresolvedDefinition,
  seed: (tx: FakeModbusTransport) => void,
  plugins: Plugins = () => undefined,
): Promise<Bound> {
  const world = await boot();
  plugins(world.ctx);
  seed(world.tx);
  world.hw.bindTypeInfo(1, def, { en: 'Unit 1' });
  const binding = world.hw.bindDefinition(1, await load(world.hw, def), RATES, { en: 'Unit 1' });
  world.kit.attach();
  await setImmediate();
  return { ...world, binding };
}

/** `bound`, and every block scanned. */
export async function scanned(
  def: UnresolvedDefinition,
  seed: (tx: FakeModbusTransport) => void,
  plugins?: Plugins,
): Promise<Bound> {
  const world = await bound(def, seed, plugins);
  world.binding.markReady();
  await world.ctx.clock.advance(millis(2 * RATE));
  return world;
}

/** One scan of every block at the `fast` rate. */
export async function nextScan(ctx: FakeContext): Promise<void> {
  await ctx.clock.advance(RATE);
}

export function request(
  ctx: FakeContext,
  verb: Method,
  at: string,
  payload?: Value,
): Promise<Response> {
  return ctx.messaging.request({
    address: address(driverId('self'), tail(at)),
    method: verb,
    ...(payload === undefined ? {} : { payload }),
  });
}

/** The body of a `GET`, or `{ error }` with its kind. */
export async function get(ctx: FakeContext, at: string): Promise<Value | { error: string }> {
  const res = await request(ctx, 'GET', at);
  return res.ok ? res.body : { error: res.error.kind };
}

/** The writes among `tx.calls`, from the call `from` on. */
export function writes(tx: FakeModbusTransport, from = 0): readonly ModbusCall[] {
  return tx.calls.slice(from).filter(({ method: name }) => !name.startsWith('read'));
}

/** What was emitted on `at`, from the event `from` on. */
export function emitted(ctx: FakeContext, at: string, from = 0): readonly Value[] {
  const wanted = address(driverId('self'), tail(at));
  return ctx.messaging.events
    .slice(from)
    .filter((event) => event.address === wanted)
    .map((event) => event.value);
}

/** The listed devices, sorted: `$unreachable` has no order. */
export async function unreachable(ctx: FakeContext): Promise<readonly string[]> {
  const body = await get(ctx, '$unreachable');
  if (!Array.isArray(body)) throw new Error(`$unreachable: ${JSON.stringify(body)}`);
  return body.map(String).sort();
}
