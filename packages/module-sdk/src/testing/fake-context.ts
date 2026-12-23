import type { DriverId } from '../driver-id.js';
import type { InstanceContext } from '../instance-context.js';
import { FakeCalendarClock } from './fake-calendar-clock.js';
import { FakeClock } from './fake-clock.js';
import { FakeLogger } from './fake-logger.js';
import { FakeMessaging } from './fake-messaging.js';
import { FakePluginRegistry } from './fake-plugin-registry.js';

/** An `InstanceContext` with every field a fake. */
export interface FakeContext extends InstanceContext {
  readonly log: FakeLogger;
  readonly clock: FakeClock;
  /** Follows `clock`. */
  readonly calendar: FakeCalendarClock;
  readonly messaging: FakeMessaging;
  readonly plugins: FakePluginRegistry;
  /** Every `reportFatal(detail)`. */
  readonly fatal: readonly string[];
}

/**
 * What every module test starts from (05 §13).
 *
 * @param opts `start` sets the calendar; without `plugins` the registry is empty; `id` is the
 *   module's driver id, `'self'` by default
 */
export function fakeContext(opts?: {
  start?: Date | string;
  plugins?: FakePluginRegistry;
  id?: DriverId;
}): FakeContext {
  const clock = new FakeClock();
  const fatal: string[] = [];
  return {
    log: new FakeLogger(),
    clock,
    // A fixed default, so that no test depends on the day it runs.
    calendar: new FakeCalendarClock(opts?.start ?? new Date(0), clock),
    messaging: new FakeMessaging(clock, opts?.id),
    plugins: opts?.plugins ?? new FakePluginRegistry(),
    fatal,
    reportFatal: (detail) => {
      fatal.push(detail);
    },
  };
}
