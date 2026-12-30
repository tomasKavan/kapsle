import type { ApiId } from './api-id.js';
import type { CalendarClock } from './calendar-clock.js';
import type { Clock } from './clock.js';
import type { DriverId } from './driver-id.js';
import type { Logger } from './logger.js';
import type { MainControl } from './main-control.js';
import type { MessagingHandle } from './messaging-handle.js';
import type { PluginRegistry } from './plugin-registry.js';

/** What `createInstance` receives, once, for the life of the instance (05 §10). */
export interface InstanceContext {
  /** The instance's own id: its key under `drivers:` or `apis:`. */
  readonly id: DriverId | ApiId;
  /** The instance's `type`; a driver's `driverTypeName` (05 §5). */
  readonly type: string;
  readonly log: Logger;
  readonly clock: Clock;
  /** Wall-clock dates, never durations. */
  readonly calendar: CalendarClock;
  readonly messaging: MessagingHandle;
  readonly plugins: PluginRegistry;
  /** Set for the `main` driver only (03 §2.2). */
  readonly mainControl?: MainControl;
  /** The daemon's state directory, the same for every instance and fixed while the daemon runs. */
  readonly stateDir: string;
  /**
   * The daemon's config directory, fixed like `stateDir`. An instance only reads there, e.g.
   * custom definitions (38 §2).
   */
  readonly configDir: string;
  /**
   * `main.logging.file` as it is now, `undefined` when not set. It can change with no `reload`, so
   * ask each time and never keep the answer (05 §10).
   */
  daemonLogFile(): string | undefined;
  /** The instance cannot continue. Never awaited, never throws (05 §12). */
  reportFatal(detail: string): void;
}
