import {
  createKit,
  type ChannelType,
  type DeviceType,
  type MethodType,
  type OptionalEndpointType,
  type ReadingType,
} from '@kapsle/module-sdk';
import { fakeContext, FakePluginRegistry, type FakeContext } from '@kapsle/module-sdk/testing';

import { createDriverKit } from '../create-driver-kit.js';
import type { DriverKit } from '../driver-kit.js';

const { device, reading, channel, method, optional, Values } = createKit('device');

/** A reading with a required sibling and an optional one. */
export const di: DeviceType<{
  readonly '@': ReadingType<{ value: boolean }>;
  readonly debounce: ChannelType<number>;
  readonly directSwitch: OptionalEndpointType<ChannelType<boolean>>;
}> = device('di', {
  '@': reading(Values.struct({ value: Values.bool() }), { subscribe: true }),
  debounce: channel(Values.uint16({ unit: 'ms' })),
  directSwitch: optional(channel(Values.bool())),
});

/** A single `channel`. */
export const ro: DeviceType<{ readonly '@': ChannelType<boolean> }> = device('ro', {
  '@': channel(Values.bool(), { subscribe: true }),
});

/** A single `method`. */
export const cmd: DeviceType<{ readonly '@': MethodType<boolean> }> = device('cmd', {
  '@': method('mutates', Values.bool()),
});

/** Siblings only, no `'@'`. */
export const bus: DeviceType<{
  readonly input: ReadingType<boolean>;
  readonly output: ChannelType<boolean>;
}> = device('bus', { input: reading(Values.bool()), output: channel(Values.bool()) });

/** A handler that binding must never call. */
export const unused = (): never => {
  throw new Error('a handler was called');
};

/** A kit on a fake context whose registry holds the fixture types. */
export function boot(): { ctx: FakeContext; plugins: FakePluginRegistry; kit: DriverKit } {
  const plugins = new FakePluginRegistry();
  for (const type of [di, ro, cmd, bus]) plugins.add('device', type.kind, type);
  const ctx = fakeContext({ plugins });
  return { ctx, plugins, kit: createDriverKit(ctx) };
}

/** The `reportFatal` details of `act`; it may also throw (09 §3.6). */
export function fatalsOf(ctx: FakeContext, act: () => unknown): readonly string[] {
  const before = ctx.fatal.length;
  try {
    act();
  } catch {
    // only the `reportFatal` call is promised
  }
  return ctx.fatal.slice(before);
}
