import type { Level } from '../level.js';
import type { Logger } from '../logger.js';

interface Entry {
  level: Level;
  msg: string;
  err?: unknown;
  fields: Record<string, unknown>;
}

/** A `Logger` that keeps its entries. */
export class FakeLogger implements Logger {
  private records: Entry[] = [];
  private bound: Record<string, unknown> = {};

  get entries(): readonly {
    level: Level;
    msg: string;
    err?: unknown;
    fields: Record<string, unknown>;
  }[] {
    return this.records;
  }

  trace(msg: string, fields?: Record<string, unknown>): void {
    this.record('trace', msg, fields);
  }

  debug(msg: string, fields?: Record<string, unknown>): void {
    this.record('debug', msg, fields);
  }

  info(msg: string, fields?: Record<string, unknown>): void {
    this.record('info', msg, fields);
  }

  warn(msg: string, fields?: Record<string, unknown>): void {
    this.record('warn', msg, fields);
  }

  error(msg: string, err?: unknown, fields?: Record<string, unknown>): void {
    this.record('error', msg, fields, err);
  }

  fatal(msg: string, err?: unknown, fields?: Record<string, unknown>): void {
    this.record('fatal', msg, fields, err);
  }

  /** Shares `entries`; the child's fields are merged into each of its entries. */
  child(fields: Record<string, unknown>): FakeLogger {
    const child = new FakeLogger();
    child.records = this.records;
    child.bound = { ...this.bound, ...fields };
    return child;
  }

  private record(level: Level, msg: string, fields?: Record<string, unknown>, err?: unknown): void {
    this.records.push({
      level,
      msg,
      ...(err === undefined ? {} : { err }),
      fields: { ...this.bound, ...fields },
    });
  }
}
