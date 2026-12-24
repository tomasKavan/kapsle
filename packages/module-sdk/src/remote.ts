import type { Value } from '@kapsle/client';

import { address as toAddress, extendTail, parseAddress, type Address } from './address.js';
import type { CallOutcome } from './call-outcome.js';
import type { Codec } from './codec.js';
import type { Deadline } from './deadline.js';
import type { DeviceType, OptionalEndpointType } from './device.js';
import type { ChannelType, EndpointType, MethodType, ReadingType } from './endpoint-types.js';
import type { Request, Response } from './envelope.js';
import type { InstanceContext } from './instance-context.js';
import { membersOf } from './members-of.js';
import type { RemoteDevice } from './remote-device.js';
import type {
  RemoteChannel,
  RemoteEndpoint,
  RemoteMethod,
  RemoteReading,
} from './remote-endpoint.js';
import { toValue } from './to-value.js';

type Field = EndpointType<unknown, unknown, string>;
type Gettable = ReadingType<unknown> | ChannelType<unknown, unknown, string>;

/** The body of a successful response; rejects with the `ResponseError` of a failed one. */
function bodyOf(response: Response): Value {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- 09 §3.11: the `ResponseError` itself, as in 10 §4
  if (!response.ok) throw response.error;
  return response.body;
}

function remoteReading(
  ctx: InstanceContext,
  address: Address,
  codec: Codec<unknown>,
): RemoteReading<unknown> {
  return {
    address,
    get: async (deadline) => codec.decode(bodyOf(await ctx.messaging.get(address, deadline))),
    subscribe: (onChange) => {
      let refused = 0;
      ctx.messaging.subscribe(address, (event) => {
        // A device tail also covers its sibling fields (05 §7).
        if (event.address !== address) return;
        let value: unknown;
        try {
          value = codec.decode(event.value);
        } catch (error) {
          refused += 1;
          // Logged once per run of refused values.
          if (refused === 1) ctx.log.error('refused the value of an event', error, { address });
          return;
        }
        if (refused > 0) ctx.log.info('events decode again', { address, refused });
        refused = 0;
        onChange(value);
      });
      return () => {
        ctx.messaging.unsubscribe(address);
      };
    },
  };
}

function remoteChannel(
  ctx: InstanceContext,
  address: Address,
  field: ChannelType<unknown, unknown, string>,
): RemoteChannel<unknown> {
  const codec = field.setCodec ?? field.codec;
  return {
    ...remoteReading(ctx, address, field.codec),
    set: async (value, deadline) =>
      codec.decode(bodyOf(await ctx.messaging.set(address, codec.encode(value), deadline))),
  };
}

function remoteMethod(
  ctx: InstanceContext,
  address: Address,
  field: MethodType<unknown, unknown, string>,
): RemoteMethod<unknown, unknown, string> {
  return {
    address,
    call: async (args, deadline): Promise<CallOutcome<unknown, string>> => {
      const payload = field.argsCodec?.encode(args);
      const response = await ctx.messaging.call(address, payload, deadline);
      if (!response.ok) {
        const { error } = response;
        if (error.kind === 'domain-error') return { ok: false, ...error };
        if (error.kind === 'unreachable' || error.kind === 'timeout') {
          return { ...error, ok: false, kind: error.kind };
        }
      }
      return { ok: true, result: field.resultCodec.decode(bodyOf(response)) };
    },
  };
}

/** A handle to `address`, decoded through the codecs of `field` (09 §3.11). */
export function remote<E extends EndpointType<unknown, unknown, string>>(
  ctx: InstanceContext,
  address: Address,
  field: E,
): RemoteEndpoint<E>;
export function remote(
  ctx: InstanceContext,
  address: Address,
  field: Field,
): RemoteReading<unknown> | RemoteMethod<unknown, unknown, string> {
  switch (field.shape) {
    case 'reading':
      return remoteReading(ctx, address, field.codec);
    case 'channel':
      return remoteChannel(ctx, address, field);
    case 'method':
      return remoteMethod(ctx, address, field);
  }
}

/** A handle to the device at `address`; `'@'` is the address itself (09 §3.11). */
export function remoteDevice<
  F extends Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>,
>(ctx: InstanceContext, address: Address, type: DeviceType<F>): RemoteDevice<F>;
export function remoteDevice(
  ctx: InstanceContext,
  address: Address,
  type: DeviceType<Record<string, Field | OptionalEndpointType>>,
): unknown {
  const { driverId, tail } = parseAddress(address);
  const types = new Map(
    Object.entries(type.fields).map(([key, field]) => [
      key,
      'optional' in field ? field.type : field,
    ]),
  );
  const fields = Object.fromEntries(
    [...types].map(([key, field]) => {
      const at = key === '@' ? address : toAddress(driverId, extendTail(tail, key));
      return [key, remote(ctx, at, field)];
    }),
  );
  const gettable = new Map(
    [...types].filter((entry): entry is [string, Gettable] => entry[1].shape !== 'method'),
  );

  /** One `GET` of the device's tail with `returnFields` (09 §3.7). */
  async function members(
    returnFields: NonNullable<Request['options']>[string],
    deadline: Deadline | undefined,
  ): Promise<ReadonlyMap<string, unknown>> {
    return membersOf(bodyOf(await ctx.messaging.get(address, deadline, { returnFields })));
  }

  function decoded(key: string, body: ReadonlyMap<string, unknown>): [string, unknown] {
    const field = gettable.get(key);
    if (field === undefined || !body.has(key)) throw new Error(`no value of the field ${key}`);
    return [key, field.codec.decode(toValue(body.get(key)))];
  }

  const root = gettable.get('@');
  return {
    address,
    fields,
    ...(root && {
      get: (deadline?: Deadline) => remoteReading(ctx, address, root.codec).get(deadline),
    }),
    getFields: async (keys: readonly string[], deadline?: Deadline) => {
      const body = await members(keys, deadline);
      return Object.fromEntries(keys.map((key) => decoded(key, body)));
    },
    getAll: async (deadline?: Deadline) => {
      const body = await members('*', deadline);
      // An unbound `optional()` field is not in the body; `decoded` rejects any other missing one.
      const sent = [...gettable.keys()].filter(
        (key) => body.has(key) || !('optional' in (type.fields[key] ?? {})),
      );
      return Object.fromEntries(sent.map((key) => decoded(key, body)));
    },
  };
}
