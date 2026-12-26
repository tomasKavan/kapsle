import type { LogSourceConfig, SystemConfig } from '../system-config.js';
import { LogPage } from '../system-log.js';
import { body, call, type Booted } from './system-fixtures.js';

export const LOG_PATH = '/var/log/app.log';

type Query = Readonly<Record<string, string | number>>;

export function source(id: string, path: string, parse = 'none'): LogSourceConfig {
  return { id, kind: 'file', path, parse };
}

export function sources(...list: LogSourceConfig[]): SystemConfig {
  return { log: { sources: list } };
}

/** A file of these lines, each ended by a newline. */
export const file = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join('');

/** One line of the daemon's log (07 §3.5). */
export function pinoLine(
  msg: string,
  level = 'info',
  fields: Readonly<Record<string, unknown>> = {},
): string {
  return JSON.stringify({ level, time: '2026-01-02T03:04:05.006Z', ...fields, msg });
}

/** The page of a `log` call that has to succeed. */
export async function page(booted: Booted, query: Query): Promise<LogPage> {
  return LogPage.codec.decode(body(await call(booted, 'log', query)));
}

export const texts = ({ lines }: LogPage): string[] => lines.map((line) => line.text);

/** The pages from the end back to the start of the file, newest page first. */
export async function back(booted: Booted, query: Query): Promise<LogPage[]> {
  const pages = [await page(booted, query)];
  for (let older = pages[0]?.older; older !== undefined; older = pages.at(-1)?.older) {
    if (pages.length === 50) throw new Error('before does not reach the start');
    pages.push(await page(booted, { ...query, before: older }));
  }
  return pages;
}

/** The pages after `since`, until the cursor stands still. */
export async function forth(booted: Booted, query: Query, since: string): Promise<LogPage[]> {
  const pages: LogPage[] = [];
  let cursor = since;
  for (;;) {
    const next = await page(booted, { ...query, since: cursor });
    pages.push(next);
    if (next.cursor === cursor) return pages;
    if (pages.length === 50) throw new Error('since does not reach the end');
    cursor = next.cursor;
  }
}
