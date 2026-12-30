import { driverId, type DriverId } from '../driver-id.js';
import type { InstanceContext } from '../instance-context.js';
import type { MainControl } from '../main-control.js';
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
 *   module's driver id, `'self'` by default; `type` is `'fake'` by default; each
 *   `ctx.daemonLogFile()` asks `daemonLogFile`, and answers `undefined` without it; `stateDir` and
 *   `configDir` are `'/nonexistent'` by default, so a test that uses files there gives a temp
 *   directory; without `mainControl` the context has no such member
 */
export function fakeContext(opts?: {
  start?: Date | string;
  plugins?: FakePluginRegistry;
  id?: DriverId;
  type?: string;
  stateDir?: string;
  configDir?: string;
  daemonLogFile?: () => string | undefined;
  mainControl?: MainControl;
}): FakeContext {
  const clock = new FakeClock();
  const fatal: string[] = [];
  const id = opts?.id ?? driverId('self');
  return {
    id,
    type: opts?.type ?? 'fake',
    log: new FakeLogger(),
    clock,
    // A fixed default, so that no test depends on the day it runs.
    calendar: new FakeCalendarClock(opts?.start ?? new Date(0), clock),
    messaging: new FakeMessaging(clock, id),
    plugins: opts?.plugins ?? new FakePluginRegistry(),
    fatal,
    stateDir: opts?.stateDir ?? '/nonexistent',
    configDir: opts?.configDir ?? '/nonexistent',
    daemonLogFile: () => opts?.daemonLogFile?.(),
    reportFatal: (detail) => {
      fatal.push(detail);
    },
    // Absent, not `undefined`, without the option: only the main driver has the member.
    ...(opts?.mainControl !== undefined && { mainControl: opts.mainControl }),
  };
}
