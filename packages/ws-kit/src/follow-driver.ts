import type { Value } from '@kapsle/client';
import {
  address,
  followIntrospection,
  isDriverKitChange,
  isDriverKitIntrospection,
  reservedTails,
  type DriverId,
  type Event,
  type IntrospectAnswer,
  type IntrospectionSource,
  type Logger,
  type MessagingHandle,
} from '@kapsle/module-sdk';
import { z } from 'zod';

import { DriverTable } from './driver-table.js';

export interface FollowedDriver {
  /** Not built on driver-kit, so it is not relayed (33 §5). */
  ignored(): boolean;
  /** Absent until the driver's introspection came. */
  table(): DriverTable | undefined;
  stop(): void;
}

/** What following a driver tells. */
export interface FollowListener {
  /** An event of the api's `$introspect` subscription, which clients share. */
  introspected(event: Event): void;
  /** The table is new or changed; `first` when there was none. */
  tabled(first: boolean): void;
  /** The driver turned out not to be built on driver-kit. */
  ignored(): void;
  /** An ignored driver turned out to be built on driver-kit now. */
  relayedAgain(): void;
}

const typed = z.object({ type: z.string() });
// `followIntrospection` checks the header, the guards below the rest
const answer = z.custom<IntrospectAnswer>((body) => typed.safeParse(body).success);

/**
 * Keeps the api's copy of one driver's table (29 §6).
 *
 * @param wasIgnored - what is known of the driver from before a lost link
 */
export function followDriver(
  messaging: MessagingHandle,
  driver: DriverId,
  log: Logger,
  listener: FollowListener,
  wasIgnored = false,
): FollowedDriver {
  const introspect = address(driver, reservedTails.introspect);
  let table: DriverTable | undefined;
  let ignored = wasIgnored;

  const source: IntrospectionSource = {
    get: async (since) => {
      const res = await messaging.introspect(driver, since);
      if (!res.ok) throw new Error(res.error.detail);
      return answer.parse(res.body);
    },
    watch: (onAnswer) => {
      messaging.subscribe(introspect, (event) => {
        const parsed = answer.safeParse(event.value);
        if (!parsed.success) return;
        onAnswer(parsed.data);
        if (!ignored) listener.introspected(event);
      });
      return () => {
        messaging.unsubscribe(introspect);
      };
    },
    // `followIntrospection` does not ask for it; clients get `$unreachable` from the driver
    watchUnreachable: () => () => undefined,
  };

  const take = (body: IntrospectAnswer): void => {
    // the guards take a wire value, which the answer came as
    const value: Value = z.custom<Value>().parse(body);
    if (body.type !== 'driver-kit') {
      table = undefined;
      if (ignored) return;
      log.warn('a driver not built on driver-kit is not relayed', { driver, type: body.type });
      ignored = true;
      listener.ignored();
      return;
    }
    const first = table === undefined;
    if (ignored) {
      ignored = false;
      listener.relayedAgain();
    }
    if (isDriverKitIntrospection(value)) table = DriverTable.of(value);
    else if (isDriverKitChange(value)) table = table?.with(value);
    else {
      log.warn('a malformed introspection', { driver });
      table = undefined;
    }
    if (table !== undefined) listener.tabled(first);
  };

  const stop = followIntrospection(source, take);
  return { ignored: () => ignored, table: () => table, stop };
}
