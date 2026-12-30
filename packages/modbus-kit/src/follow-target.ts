import {
  address,
  matchesDeviceType,
  reservedTails,
  tail,
  watchDevice,
  type DriverId,
  type InstanceContext,
  type IntrospectAnswer,
  type IntrospectionSource,
  type MessagingHandle,
} from '@kapsle/module-sdk';

import { MODBUS_RAW } from './modbus-raw.js';

type Listener = (matched: boolean) => void;

/** One watch of a driver's `raw`, shared by the facades of one instance. */
interface Watch {
  readonly listeners: Set<Listener>;
  /** Absent until the first result. */
  matched?: boolean;
  stop: () => void;
}

// `subscribe` replaces the handler of an address (05 §4): one watch per instance and driver.
const watches = new WeakMap<MessagingHandle, Map<DriverId, Watch>>();

// `followIntrospection` checks the header, `watchDevice` the rest.
function isAnswer(value: unknown): value is IntrospectAnswer {
  return typeof value === 'object' && value !== null && 'type' in value && 'form' in value;
}

function sourceOf(messaging: MessagingHandle, driver: DriverId): IntrospectionSource {
  const introspect = address(driver, reservedTails.introspect);
  const unreachable = address(driver, reservedTails.unreachable);
  return {
    get: async (since) => {
      const response = await messaging.introspect(driver, since);
      const body: unknown = response.ok ? response.body : undefined;
      if (!isAnswer(body)) throw new Error('no introspection answer');
      return body;
    },
    watch: (onAnswer) => {
      messaging.subscribe(introspect, (event) => {
        const value: unknown = event.value;
        if (isAnswer(value)) onAnswer(value);
      });
      return () => {
        messaging.unsubscribe(introspect);
      };
    },
    watchUnreachable: (onList) => {
      messaging.subscribe(unreachable, ({ value }) => {
        if (!Array.isArray(value)) return;
        onList(value.flatMap((item) => (typeof item === 'string' ? [tail(item)] : [])));
      });
      return () => {
        messaging.unsubscribe(unreachable);
      };
    },
  };
}

function start(ctx: InstanceContext, driver: DriverId): Watch {
  const watch: Watch = { listeners: new Set(), stop: () => undefined };
  watch.stop = watchDevice(
    sourceOf(ctx.messaging, driver),
    tail('raw'),
    (ref, kind) => ref !== null && kind !== undefined && matchesDeviceType(ref, kind, MODBUS_RAW),
    (matched) => {
      watch.matched = matched;
      if (!matched) {
        ctx.log.error('the target of modbus-relay is not a Raw Relay Driver', undefined, {
          driverId: driver,
        });
      }
      for (const listener of watch.listeners) listener(matched);
    },
  );
  return watch;
}

/**
 * Tells `listener` whether `<driver>:raw` matches `MODBUS_RAW`, now and after each change
 * (11 §4). Returns the function that stops it.
 */
export function followTarget(
  ctx: InstanceContext,
  driver: DriverId,
  listener: Listener,
): () => void {
  const byDriver = watches.get(ctx.messaging) ?? new Map<DriverId, Watch>();
  watches.set(ctx.messaging, byDriver);
  const watch = byDriver.get(driver) ?? start(ctx, driver);
  byDriver.set(driver, watch);
  watch.listeners.add(listener);
  if (watch.matched !== undefined) listener(watch.matched);

  return () => {
    if (!watch.listeners.delete(listener) || watch.listeners.size > 0) return;
    watch.stop();
    byDriver.delete(driver);
  };
}
