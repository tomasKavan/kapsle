import type { CalendarClock } from './calendar-clock.js';
import type { Clock } from './clock.js';
import type { Logger } from './logger.js';
import type { MessagingHandle } from './messaging-handle.js';
import type { PluginRegistry } from './plugin-registry.js';

/** What `createInstance` receives, once, for the life of the instance (05 §10). */
export interface InstanceContext {
  readonly log: Logger;
  readonly clock: Clock;
  /** Wall-clock dates, never durations. */
  readonly calendar: CalendarClock;
  readonly messaging: MessagingHandle;
  readonly plugins: PluginRegistry;
  /** The instance cannot continue. Never awaited, never throws (05 §12). */
  reportFatal(detail: string): void;
}
