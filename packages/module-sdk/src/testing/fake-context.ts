import type { DriverId } from '../driver-id.js';
import type { InstanceContext } from '../instance-context.js';
import { NotImplemented } from '../not-implemented.js';
import type { FakeCalendarClock } from './fake-calendar-clock.js';
import type { FakeClock } from './fake-clock.js';
import type { FakeLogger } from './fake-logger.js';
import type { FakeMessaging } from './fake-messaging.js';
import type { FakePluginRegistry } from './fake-plugin-registry.js';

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
  throw new NotImplemented(opts);
}
