import type { Writable } from 'node:stream';
import type { Level, Logger } from '@kapsle/module-sdk';

import type { LogMessage } from './log-message.js';
import type { Placement } from './placement.js';

/** `main.logging` of the config (07 §3.3). */
export interface LoggingSettings {
  readonly level: Level;
  /** Path of the log file; appended to. Left out: stdout only. */
  readonly file?: string;
  /** Readable text on stdout; the file stays NDJSON (07 §3.4). */
  readonly pretty: boolean;
}

/** The instance a `LogMessage` came from (07 §3.5). */
export interface LogSource {
  readonly instanceId: string;
  readonly placement: Placement;
}

/** What `createLogSinks` needs from outside (03 §1.1.6). */
export interface LogSinksDeps {
  /** Default: the process's stdout. */
  readonly stdout?: Writable;
}

/** The one writer of the daemon's log (07 §3.2). */
export interface LogSinks {
  /** The logger of `main` itself. It and its children stay valid across `reconfigure`. */
  readonly log: Logger;
  /** Writes a line of an instance. `source` wins over message fields of the same name. */
  write(source: LogSource, message: LogMessage): void;
  /**
   * Replaces the settings for all lines from now on (07 §3.3.1). Rejects when the file cannot be
   * opened; the former settings then stay.
   */
  reconfigure(settings: LoggingSettings): Promise<void>;
  /** Resolves when every line written so far has reached its destinations. */
  flush(): Promise<void>;
  /** Flushes and closes the file. stdout is left open. */
  close(): Promise<void>;
}

/** Starts logging as before the config is read: stdout only, NDJSON, level `info` (07 §3.3.1). */
export function createLogSinks(deps?: LogSinksDeps): LogSinks {
  throw new Error('NotImplemented', { cause: deps });
}
