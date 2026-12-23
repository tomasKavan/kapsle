import type { Level, Logger } from '@kapsle/module-sdk';
import { pino } from 'pino';

/** Takes one log call; `fields` holds those of every `child()` and of the call. */
export type EmitLog = (
  level: Level,
  msg: string,
  fields: Record<string, unknown>,
  err: Record<string, unknown> | undefined,
) => void;

const serializeError = (err: unknown): Record<string, unknown> | undefined => {
  if (err === undefined) return undefined;
  if (err instanceof Error) return { ...pino.stdSerializers.err(err) };
  if (typeof err === 'object' && err !== null) return { ...err };
  return { message: typeof err === 'string' ? err : JSON.stringify(err) };
};

/** An Error has no enumerable message or stack: as a field it would be written as `{}`. */
const serializeFields = (fields: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [
      name,
      value instanceof Error ? serializeError(value) : value,
    ]),
  );

/** The `Logger` shape of 07 §3.2 over one `emit`, the same for `main` and for an instance. */
export function createScopedLogger(emit: EmitLog, bound: Record<string, unknown> = {}): Logger {
  const plain = (level: Level) => (msg: string, fields?: Record<string, unknown>) => {
    emit(level, msg, serializeFields({ ...bound, ...fields }), undefined);
  };
  const failure =
    (level: Level) => (msg: string, err?: unknown, fields?: Record<string, unknown>) => {
      emit(level, msg, serializeFields({ ...bound, ...fields }), serializeError(err));
    };
  return {
    trace: plain('trace'),
    debug: plain('debug'),
    info: plain('info'),
    warn: plain('warn'),
    error: failure('error'),
    fatal: failure('fatal'),
    child: (fields) => createScopedLogger(emit, { ...bound, ...fields }),
  };
}
