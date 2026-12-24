import type { Value } from '@kapsle/client';
import {
  address,
  type CallOutcome,
  createKit,
  driverId,
  tail,
  type ChannelType,
  type DeviceType,
  type MethodType,
  type OptionalEndpointType,
  type ReadingType,
  type Request,
  type Response,
} from '@kapsle/module-sdk';
import type { FakeContext } from '@kapsle/module-sdk/testing';

import type { DriverKit } from '../driver-kit.js';
import { boot } from './bind-fixtures.js';

const { device, reading, channel, method, optional, Values } = createKit('device');

/** A struct `'@'` with siblings of every shape, subscribeable or not. */
export const meter: DeviceType<{
  readonly '@': ChannelType<{ on: boolean }>;
  readonly level: ReadingType<number>;
  readonly limit: ChannelType<number>;
  readonly total: ReadingType<Date>;
  readonly reset: MethodType<void>;
  readonly extra: OptionalEndpointType<ChannelType<boolean>>;
}> = device('meter', {
  '@': channel(Values.struct({ on: Values.bool() }), { subscribe: true }),
  level: reading(Values.uint16(), { subscribe: true }),
  limit: channel(Values.uint16()),
  total: reading(Values.timestamp()),
  reset: method('mutates', Values.void),
  extra: optional(channel(Values.bool())),
});

/** `boot()` with `meter` in the registry too. */
export function bootDispatch(): ReturnType<typeof boot> {
  const booted = boot();
  booted.plugins.add('device', meter.kind, meter);
  return booted;
}

export interface MeterHandlers {
  readonly '@': { onGet(): { on: boolean }; onSet(value: { on: boolean }): { on: boolean } };
  readonly level: { onGet(): number };
  readonly limit: { onGet(): number; onSet(value: number): number };
  readonly total: { onGet(): Date };
  readonly reset: { onCall(): Promise<CallOutcome<void>> };
}

/** Handlers for `meter` that answer fixed values; `extra` stays unbound. */
export function meterHandlers(): MeterHandlers {
  return {
    '@': { onGet: () => ({ on: true }), onSet: (value: { on: boolean }) => value },
    level: { onGet: () => 3 },
    limit: { onGet: () => 9, onSet: (value: number) => value },
    total: { onGet: () => new Date(5000) },
    reset: { onCall: () => Promise.resolve({ ok: true as const, result: undefined }) },
  };
}

/** Sends a request to the driver as a consumer would; `at` is the tail. */
export function send(
  ctx: FakeContext,
  method: Request['method'],
  at: string,
  extra: { payload?: Value; options?: Request['options'] } = {},
): Promise<Response> {
  return ctx.messaging.request({ address: address(driverId('self'), tail(at)), method, ...extra });
}

/** What a response says: its body, or its error kind. */
export function answer(res: Response): { body: Value } | { error: string } {
  return res.ok ? { body: res.body } : { error: res.error.kind };
}

/**
 * `kit.attach()`, keeping what it registers. `escaped` holds what the handler rejected with, which
 * the fake would otherwise turn into an `internal-error` of its own.
 */
export function attachWatched(
  ctx: FakeContext,
  kit: DriverKit,
): { handler: (req: Request) => Promise<Response>; seen: Request[]; escaped: unknown[] } {
  const seen: Request[] = [];
  const escaped: unknown[] = [];
  let registered: ((req: Request) => Promise<Response>) | undefined;
  const register = ctx.messaging.onRequest.bind(ctx.messaging);
  ctx.messaging.onRequest = (handler) => {
    registered = handler;
    register(async (req) => {
      seen.push(req);
      try {
        return await handler(req);
      } catch (error) {
        escaped.push(error);
        throw error;
      }
    });
  };
  kit.attach();
  if (registered === undefined) throw new Error('attach() registered no onRequest');
  return { handler: registered, seen, escaped };
}
