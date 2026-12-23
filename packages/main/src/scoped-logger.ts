import type { Level, Logger } from '@kapsle/module-sdk';
import { pino } from 'pino';

/** Takes one log call; `fields` holds those of every `child()` and of the call. */
export type EmitLog = (
  level: Level,
  msg: string,
  fields: Record<string, unknown>,
  err: Record<string, unknown> | undefined,
) => void;

/** Written for a value that throws when it is read: a log call never throws (07 §3.2). */
const UNREADABLE = '[unreadable]';

const serializeError = (err: unknown): Record<string, unknown> | undefined => {
  if (err === undefined) return undefined;
  try {
    if (err instanceof Error) return { ...pino.stdSerializers.err(err) };
    if (typeof err === 'object' && err !== null) return { ...err };
    // `JSON.stringify` throws on a bigint.
    return {
      message:
        typeof err === 'string' || typeof err === 'bigint' ? String(err) : JSON.stringify(err),
    };
  } catch {
    return { message: UNREADABLE };
  }
};

/**
 * Reads the caller's fields one by one, so that a throwing getter costs only its own value.
 * An Error has no enumerable message or stack: as a field it would be written as `{}`.
 */
const readFields = (fields: Record<string, unknown> = {}): Record<string, unknown> =>
  Object.fromEntries(
    Object.keys(fields).map((name): [string, unknown] => {
      try {
        const value = fields[name];
        return [name, value instanceof Error ? serializeError(value) : value];
      } catch {
        return [name, UNREADABLE];
      }
    }),
  );

/** The `Logger` shape of 07 §3.2 over one `emit`, the same for `main` and for an instance. */
export function createScopedLogger(emit: EmitLog, bound: Record<string, unknown> = {}): Logger {
  const plain = (level: Level) => (msg: string, fields?: Record<string, unknown>) => {
    emit(level, msg, { ...bound, ...readFields(fields) }, undefined);
  };
  const failure =
    (level: Level) => (msg: string, err?: unknown, fields?: Record<string, unknown>) => {
      emit(level, msg, { ...bound, ...readFields(fields) }, serializeError(err));
    };
  return {
    trace: plain('trace'),
    debug: plain('debug'),
    info: plain('info'),
    warn: plain('warn'),
    error: failure('error'),
    fatal: failure('fatal'),
    child: (fields) => createScopedLogger(emit, { ...bound, ...readFields(fields) }),
  };
}
