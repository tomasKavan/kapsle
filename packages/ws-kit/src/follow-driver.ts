import type { Value } from '@kapsle/client';
import {
  address,
  followIntrospection,
  isDriverKitChange,
  isDriverKitIntrospection,
  reservedTails,
  type DriverId,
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

const typed = z.object({ type: z.string() });
// `followIntrospection` checks the header, the guards below the rest
const answer = z.custom<IntrospectAnswer>((body) => typed.safeParse(body).success);

/** Keeps the api's copy of one driver's table (29 §6). */
export function followDriver(
  messaging: MessagingHandle,
  driver: DriverId,
  log: Logger,
): FollowedDriver {
  const introspect = address(driver, reservedTails.introspect);
  let table: DriverTable | undefined;
  let ignored = false;

  const source: IntrospectionSource = {
    get: async (since) => {
      const res = await messaging.introspect(driver, since);
      if (!res.ok) throw new Error(res.error.detail);
      return answer.parse(res.body);
    },
    watch: (onAnswer) => {
      messaging.subscribe(introspect, (event) => {
        const parsed = answer.safeParse(event.value);
        if (parsed.success) onAnswer(parsed.data);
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
      if (!ignored) {
        log.warn('a driver not built on driver-kit is not relayed', { driver, type: body.type });
      }
      ignored = true;
      table = undefined;
      return;
    }
    ignored = false;
    if (isDriverKitIntrospection(value)) table = DriverTable.of(value);
    else if (isDriverKitChange(value)) table = table?.with(value);
    else {
      log.warn('a malformed introspection', { driver });
      table = undefined;
    }
  };

  const stop = followIntrospection(source, take);
  return { ignored: () => ignored, table: () => table, stop };
}
