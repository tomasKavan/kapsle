import type { DeviceFields, DeviceHandlers } from '@kapsle/driver-kit';
import type { ResolvedChannel, ResolvedNode } from '@kapsle/hw-definitions';
import type { BindHandlers, ChannelType, ReadingType, Request } from '@kapsle/module-sdk';

import { decodeValue } from './decode-value.js';
import { endpointWriter } from './endpoint-writer.js';
import type { WireBindCtx } from './wire-bind-ctx.js';

/**
 * The handlers of the generic walk (12 §7). A `method` has none: only a binder can call it.
 */
export function channelHandlers(
  fields: DeviceFields,
  channel: ResolvedChannel,
  ctx: WireBindCtx,
): DeviceHandlers<DeviceFields> {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([key, entry]) => {
      const type = 'optional' in entry ? entry.type : entry;
      const node = channel.fields[key];
      if (node === undefined || type.shape === 'method') return [];
      return [[key, valueHandlers(type, node, ctx)]];
    }),
  );
}

function valueHandlers(
  type: ReadingType<unknown> | ChannelType<unknown, unknown, string>,
  node: ResolvedNode,
  ctx: WireBindCtx,
): BindHandlers<unknown, unknown> {
  const onGet = (): unknown => type.codec.decode(decodeValue(type.schema, node, ctx.cache));
  if (type.shape === 'reading') return { onGet };
  const codec = type.setCodec ?? type.codec;
  const write = endpointWriter(type.setSchema ?? type.schema, node, ctx);
  return {
    onGet,
    onSet: async (value: unknown, { deadline }: Request) => {
      await write(codec.encode(value), deadline);
      return value;
    },
  };
}
