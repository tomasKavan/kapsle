import {
  SourceUnreachable,
  type DeviceFields,
  type DeviceHandlers,
  type DriverKit,
} from '@kapsle/driver-kit';
import type { ResolvedChannel, ResolvedDefinition, ResolvedFeature } from '@kapsle/hw-definitions';
import {
  address,
  deadlineFrom,
  defaultRequestTimeout,
  driverId,
  groupId,
  messageId,
  resolveText,
  tail,
  type BindHandlers,
  type CalendarClock,
  type CallOutcome,
  type Clock,
  type DeviceType,
  type LocalizedText,
  type Logger,
  type Request,
  type Tail,
} from '@kapsle/module-sdk';

import type { ModbusTransport } from '../modbus-transport.js';
import { blocksOf } from './blocks-of.js';
import type { BoundDefinition } from './bound-definition.js';
import { channelHandlers } from './channel-handlers.js';
import { DefaultScanCache } from './default-scan-cache.js';
import { hasPolledMember } from './has-polled-member.js';
import type { ModbusKindBinder } from './modbus-kind-binder.js';
import { outcomeOf } from './outcome-of.js';
import type { RateTable } from './rate-table.js';
import { scheduleOf, startScanLoop } from './scan-loop.js';
import { UnitReachability } from './unit-reachability.js';
import { ValueEvents } from './value-events.js';
import type { WireBindCtx } from './wire-bind-ctx.js';

/** What `resolveDefinition()` found under one kind. */
interface Kind {
  readonly type: DeviceType<DeviceFields>;
  readonly binder: ModbusKindBinder | undefined;
}

interface Env {
  readonly kit: DriverKit;
  readonly tx: ModbusTransport;
  readonly clock: Clock;
  readonly calendar: CalendarClock;
  readonly log: Logger;
}

/**
 * Binds every channel of `def` as a device of unit `unitId` (12 §4, §7–§9).
 *
 * @throws Error when a kind or a rate name is unknown, or a channel has a `polled` member
 */
export function bindDefinition(
  env: Env,
  kinds: ReadonlyMap<string, Kind>,
  unitId: number,
  def: ResolvedDefinition,
  rates: RateTable,
  unitLabel: LocalizedText,
): BoundDefinition {
  const { kit, tx, clock, log } = env;
  // Checked first, so that a refused definition binds nothing.
  const features = def.features.map((feature) => ({ feature, kind: kindOf(kinds, feature) }));
  const schedule = scheduleOf(def.blocks, rates);

  const cache = new DefaultScanCache(def.blocks, env.calendar);
  const ctx: WireBindCtx = { tx, unitId, cache, outcomeOf };
  const reachability = new UnitReachability(kit, cache, log);
  const events = new ValueEvents(reachability, log);
  const unit = String(unitId);
  const tails: Tail[] = [];
  let stop: (() => void) | undefined;
  let unbound = false;

  /** A unit that may have failed its handshake is not touched (12 §13). */
  const ready = (): boolean => stop !== undefined;

  kit.defineGroup(groupId(unit), { label: unitLabel });
  const groups = def.groups.map((group, order) => {
    const id = groupId(`${unit}/${group.id}`);
    kit.defineGroup(id, { label: group.label, parent: groupId(unit), order });
    return id;
  });

  /** Tells what a `SET` changed: reachability first, as `driver-kit` silences the unreachable. */
  const written = (blocks: readonly string[]): void => {
    reachability.update();
    events.changed(blocks);
  };

  const bindChannel = (feature: ResolvedFeature, kind: Kind, channel: ResolvedChannel): void => {
    const at = tail(`${unit}.${feature.kind}.${String(channel.nn).padStart(2, '0')}`);
    // A field the binder returns is the binder's as a whole; the walk serves the others (12 §8).
    const given = {
      ...channelHandlers(kind.type.fields, channel, ctx),
      ...kind.binder?.bind(ctx, { ...feature, channels: [channel] }, kind.type),
    };
    const handlers = Object.fromEntries(
      Object.entries(given).flatMap(([key, handler]) => {
        const node = channel.fields[key];
        if (node === undefined || handler === undefined) return [];
        const afterSet = (): void => {
          written(blocksOf(node));
        };
        return [[key, wrapped(handler, ready, afterSet)]];
      }),
    );
    const device = kit.bindDevice(at, kind.type, handlers, {
      group: groupId(feature.group === undefined ? unit : `${unit}/${feature.group}`),
      ...(channel.label === undefined ? {} : { label: labelOf(channel.label, unit) }),
    });
    tails.push(at);
    reachability.add(at, Object.values(channel.fields));

    for (const [key, entry] of Object.entries(kind.type.fields)) {
      const type = 'optional' in entry ? entry.type : entry;
      const node = channel.fields[key];
      const handle = device.fields[key];
      const handler = handlers[key];
      if (node === undefined || handle === undefined || handler?.onGet === undefined) continue;
      if (type.shape === 'method' || !type.subscribe) continue;
      const onGet = handler.onGet.bind(handler);
      events.add({
        device: at,
        tail: handle.tail,
        shape: type.shape,
        blocks: new Set(blocksOf(node)),
        read: () => onGet(ownGet(handle.tail, clock)),
        encode: (value) => type.codec.encode(value),
        emit: (value) => {
          handle.emit(value);
        },
      });
    }
  };

  for (const { feature, kind } of features) {
    for (const channel of feature.channels) bindChannel(feature, kind, channel);
  }
  kit.setReachable(tails, false);

  return {
    unitId,
    health: () => tx.health(unitId),
    markReady: () => {
      if (unbound || stop !== undefined) return;
      stop = startScanLoop(tx, unitId, schedule, cache, clock, log, (block, changed) => {
        if (tx.health(unitId).state === 'offline') reachability.setUnit(false);
        else if (!cache.polledStatus(block.id).stale) reachability.setUnit(true);
        reachability.update();
        if (changed) events.changed([block.id]);
      });
    },
    unbind: () => {
      if (unbound) return;
      unbound = true;
      stop?.();
      for (const at of tails) kit.unbindDevice(at);
      for (const id of groups) kit.removeGroup(id);
    },
  };
}

function kindOf(kinds: ReadonlyMap<string, Kind>, { kind }: ResolvedFeature): Kind {
  const found = kinds.get(kind);
  if (found === undefined) {
    throw new Error(`kind "${kind}" is unknown: call resolveDefinition() before bindDefinition()`);
  }
  for (const entry of Object.values(found.type.fields)) {
    const type = 'optional' in entry ? entry.type : entry;
    if (type.shape !== 'channel') continue;
    const { schema, setSchema } = type;
    if (hasPolledMember(schema) || (setSchema !== undefined && hasPolledMember(setSchema))) {
      throw new Error(`kind "${kind}": a channel cannot have a \`polled\` member`);
    }
  }
  return found;
}

/** `handler`, refusing until `ready()` and calling `written` after each good `SET`. */
function wrapped(
  handler: NonNullable<DeviceHandlers<DeviceFields>[string]>,
  ready: () => boolean,
  written: () => void,
): BindHandlers<unknown, unknown, string> {
  const source: BindHandlers<unknown, unknown, string> = handler;
  // Bound, so that a binder's handler object may use `this`.
  const onGet = source.onGet?.bind(source);
  const onSet = source.onSet?.bind(source);
  const onCall = source.onCall?.bind(source);
  // A `CALL` resolves it: `driver-kit` answers a thrown `SourceUnreachable` for `GET`/`SET` only.
  const notReady: CallOutcome<never> = {
    ok: false,
    kind: 'unreachable',
    detail: 'the unit is not ready',
  };
  const checkReady = (): void => {
    if (!ready()) throw new SourceUnreachable(notReady.detail);
  };
  return {
    ...(onGet === undefined
      ? {}
      : {
          onGet: (req: Request) => {
            checkReady();
            return onGet(req);
          },
        }),
    ...(onCall === undefined
      ? {}
      : {
          onCall: async (args: unknown, req: Request) => (ready() ? onCall(args, req) : notReady),
        }),
    ...(onSet === undefined
      ? {}
      : {
          onSet: async (value: unknown, req: Request) => {
            checkReady();
            const echo: unknown = await onSet(value, req);
            written();
            return echo;
          },
        }),
  };
}

function labelOf(label: LocalizedText, unit: string): string {
  // A definition writes a label as a plain string; `BindOptions` takes no other form.
  return resolveText(label, ['en']).replaceAll('{unit}', unit);
}

/** The `GET` the kit makes of a handler itself. A driver is not told its own id. */
function ownGet(at: Tail, clock: Clock): Request {
  return {
    v: 1,
    id: messageId(`scan:${at}`),
    address: address(driverId('self'), at),
    method: 'GET',
    deadline: deadlineFrom(clock, defaultRequestTimeout),
    origin: { instanceId: driverId('modbus-kit'), instanceType: 'driver' },
  };
}
