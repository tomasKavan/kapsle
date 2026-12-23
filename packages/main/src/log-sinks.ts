import type { Writable } from 'node:stream';
import type { Level, Logger } from '@kapsle/module-sdk';
import { pino, type Logger as PinoLogger } from 'pino';
import { prettyFactory } from 'pino-pretty';

import { drainStream } from './drain-stream.js';
import { openLogFile, type LogFile } from './log-file.js';
import type { LogMessage } from './log-message.js';
import type { Placement } from './placement.js';
import { createScopedLogger } from './scoped-logger.js';

/** The keys pino writes itself on every line (07 §3.5). */
const RESERVED = new Set(['level', 'time', 'msg']);

/** The keys of one line besides `level`, `time` and `msg`; no key appears twice (07 §3.5). */
function logRecord(
  fields: Readonly<Record<string, unknown>>,
  err: Readonly<Record<string, unknown>> | undefined,
  source: LogSource | undefined,
): Record<string, unknown> {
  const entries = Object.entries(fields).map(([name, value]): [string, unknown] => {
    let key = name;
    if (RESERVED.has(name) || (name === 'err' && err !== undefined)) {
      do key = `field.${key}`;
      while (Object.hasOwn(fields, key));
    }
    return [key, value];
  });
  return {
    ...Object.fromEntries(entries),
    ...(err === undefined ? {} : { err }),
    ...(source === undefined ? {} : { instanceId: source.instanceId, placement: source.placement }),
  };
}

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
export function createLogSinks(deps: LogSinksDeps = {}): LogSinks {
  const stdout = deps.stdout ?? process.stdout;
  const colorize = 'isTTY' in stdout && stdout.isTTY;
  let settings: LoggingSettings = { level: 'info', pretty: false };
  let file: LogFile | undefined;
  let closing: Promise<unknown> = Promise.resolve();
  let queue: Promise<unknown> = Promise.resolve();

  const build = (): PinoLogger => {
    const pretty = settings.pretty ? prettyFactory({ colorize }) : undefined;
    const toStdout = (line: string): void => {
      stdout.write(pretty === undefined ? line : pretty(line));
    };
    const streams = [{ level: 'trace' as const, stream: { write: toStdout } }];
    if (file !== undefined) streams.push({ level: 'trace', stream: file });
    return pino(
      {
        level: settings.level,
        base: null,
        timestamp: pino.stdTimeFunctions.isoTime,
        formatters: { level: (label) => ({ level: label }) },
        // Replaces pino's default, which would serialize a serialized err again.
        serializers: { err: (err: unknown) => err },
      },
      pino.multistream(streams),
    );
  };
  let writer = build();

  const emit = (
    level: Level,
    msg: string,
    fields: Readonly<Record<string, unknown>>,
    err: Readonly<Record<string, unknown>> | undefined,
    source?: LogSource,
  ): void => {
    writer[level](logRecord(fields, err, source), msg);
  };
  const log = createScopedLogger(emit);

  const retire = (old: LogFile | undefined): Promise<unknown> => {
    if (old !== undefined) closing = Promise.all([closing, old.close()]);
    return closing;
  };

  const open = async (path: string): Promise<LogFile> => {
    const opened: LogFile = await openLogFile(path, (err) => {
      if (file === opened) {
        file = undefined;
        writer = build();
      }
      log.error('log file failed', err, { path });
    });
    return opened;
  };

  // One change of the file at a time: overlapping calls would leak a stream.
  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const result = queue.then(task);
    const settled = (): void => undefined;
    queue = result.then(settled, settled);
    return result;
  };

  return {
    log,
    write: (source, message) => {
      emit(message.level, message.msg, message.fields, message.err, source);
    },
    reconfigure: (next) =>
      enqueue(async () => {
        const former = file;
        let replacement: LogFile | undefined;
        if (next.file !== undefined) {
          replacement = former?.path === next.file ? former : await open(next.file);
        }
        settings = { ...next };
        file = replacement;
        writer = build();
        if (former !== replacement) await retire(former);
      }),
    flush: async () => {
      await Promise.all([drainStream(stdout), file?.flush(), closing]);
    },
    close: () =>
      enqueue(async () => {
        const former = file;
        file = undefined;
        writer = build();
        await Promise.all([drainStream(stdout), retire(former)]);
      }),
  };
}
