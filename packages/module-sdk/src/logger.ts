/**
 * A scoped logger (07 §3.2). A call never blocks and is never awaited. `msg` is one English line;
 * values go to `fields`.
 */
export interface Logger {
  trace(msg: string, fields?: Record<string, unknown>): void;
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, err?: unknown, fields?: Record<string, unknown>): void;
  fatal(msg: string, err?: unknown, fields?: Record<string, unknown>): void;
  /** A logger that adds `fields` to each of its entries, e.g. `{ correlationId }`. */
  child(fields: Record<string, unknown>): Logger;
}
