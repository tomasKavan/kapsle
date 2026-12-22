import type { Level } from '../level.js';
import type { Logger } from '../logger.js';
import { NotImplemented } from '../not-implemented.js';

/** A `Logger` that keeps its entries. */
export class FakeLogger implements Logger {
  get entries(): readonly {
    level: Level;
    msg: string;
    err?: unknown;
    fields: Record<string, unknown>;
  }[] {
    throw new NotImplemented();
  }

  trace(msg: string, fields?: Record<string, unknown>): void {
    throw new NotImplemented(msg, fields);
  }

  debug(msg: string, fields?: Record<string, unknown>): void {
    throw new NotImplemented(msg, fields);
  }

  info(msg: string, fields?: Record<string, unknown>): void {
    throw new NotImplemented(msg, fields);
  }

  warn(msg: string, fields?: Record<string, unknown>): void {
    throw new NotImplemented(msg, fields);
  }

  error(msg: string, err?: unknown, fields?: Record<string, unknown>): void {
    throw new NotImplemented(msg, err, fields);
  }

  fatal(msg: string, err?: unknown, fields?: Record<string, unknown>): void {
    throw new NotImplemented(msg, err, fields);
  }

  /** Shares `entries`; the child's fields are merged into each of its entries. */
  child(fields: Record<string, unknown>): FakeLogger {
    throw new NotImplemented(fields);
  }
}
