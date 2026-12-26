import { parsePinoLine } from './parse-log-line.js';
import type { SystemHost } from './system-host.js';
import { LEVELS, type LogCursor, type LogLine, type LogPage, type LogQuery } from './system-log.js';

/** 17 §1: a page has at most 200 lines, from at most 1 MB of the log. */
const MAX_LINES = 200;
const WINDOW = 1024 * 1024;

const NEWLINE = 0x0a;
/** The most bytes a UTF-8 character has after its first one. */
const MAX_CONTINUATION = 3;

export type LogRead =
  | { readonly ok: true; readonly page: LogPage }
  | {
      readonly ok: false;
      readonly kind: 'unreachable' | 'cursor-invalid';
      readonly detail: string;
    };

type Failure = Extract<LogRead, { readonly ok: false }>;

type Bytes = { readonly ok: true; readonly bytes: Uint8Array } | Failure;

/** The file of one call: the inode it started with, and what a page takes from it. */
interface Reading {
  readonly read: (offset: number, length: number) => Promise<Bytes>;
  readonly inode: number;
  readonly limit: number;
  /** A line of the file, or `undefined` when the filters leave it out. */
  readonly line: (bytes: Uint8Array) => LogLine | undefined;
}

/** One page of a file source (17 §7). `since` wins over `before`: 17 names no answer for both. */
export async function readLogPage(
  host: SystemHost,
  source: { readonly path: string; readonly parse: string },
  query: LogQuery,
): Promise<LogRead> {
  const stat = await host.statFile(source.path);
  if (!stat.ok) return { ok: false, kind: 'unreachable', detail: stat.detail };
  const { inode, size } = stat.value;

  const cursor = query.since ?? query.before;
  const offset = cursor === undefined ? undefined : offsetOf(cursor, inode);
  if (cursor !== undefined && (offset === undefined || offset > size)) return invalid(cursor);

  const reading: Reading = {
    inode,
    limit: Math.min(query.limit ?? MAX_LINES, MAX_LINES),
    line: (bytes) => {
      const raw = new TextDecoder().decode(bytes);
      const line = source.parse === 'pino' ? parsePinoLine(raw) : { text: raw };
      return passes(line, query) ? line : undefined;
    },
    read: async (from, length) => {
      const result = await host.readFileAt(source.path, from, length);
      if (!result.ok) return { ok: false, kind: 'unreachable', detail: result.detail };
      if (result.value.inode === inode) return { ok: true, bytes: result.value.bytes };
      // Rotated since `statFile`.
      return cursor === undefined
        ? { ok: false, kind: 'unreachable', detail: `${source.path} was rotated` }
        : invalid(cursor);
    },
  };

  if (query.since !== undefined && offset !== undefined) return forward(reading, offset);
  if (offset !== undefined) return backward(reading, offset);
  const end = await lastEnd(reading, size);
  return typeof end === 'number' ? backward(reading, end) : end;
}

/** The lines from `from` on. */
async function forward(reading: Reading, from: number): Promise<LogRead> {
  // The byte after the window tells a line that just fits from a longer one.
  const read = await reading.read(from, WINDOW + 1);
  if (!read.ok) return read;
  const { bytes } = read;
  const lines: LogLine[] = [];
  const take = (part: Uint8Array): void => {
    const line = reading.line(part);
    if (line !== undefined) lines.push(line);
  };

  let done = 0;
  while (lines.length < reading.limit) {
    const newline = bytes.indexOf(NEWLINE, done);
    if (newline < 0) break;
    take(bytes.subarray(done, newline));
    done = newline + 1;
  }
  // A line over 1 MB is given in pieces (17 §7).
  if (done === 0 && reading.limit > 0 && bytes.length > WINDOW) {
    done = WINDOW;
    while (done > WINDOW - MAX_CONTINUATION && isContinuation(bytes[done])) done -= 1;
    take(bytes.subarray(0, done));
  }
  return page(reading.inode, lines, from + done, from);
}

/** The lines before `end`. */
async function backward(reading: Reading, end: number): Promise<LogRead> {
  if (reading.limit === 0) return page(reading.inode, [], end, end);
  // The byte before the window tells whether it starts with a whole line.
  const start = Math.max(0, end - WINDOW - 1);
  const read = await reading.read(start, end - start);
  if (!read.ok) return read;
  const { bytes } = read;
  const newline = bytes.indexOf(NEWLINE);
  const lines: LogLine[] = [];
  const take = (from: number, to: number): void => {
    const line = reading.line(bytes.subarray(from, bytes[to - 1] === NEWLINE ? to - 1 : to));
    if (line !== undefined) lines.unshift(line);
  };

  // No line starts in the window: a piece of a line over 1 MB.
  if (start > 0 && (newline < 0 || newline === bytes.length - 1)) {
    const cut = bytes.length - WINDOW;
    let from = cut;
    while (from < cut + MAX_CONTINUATION && isContinuation(bytes[from])) from += 1;
    take(from, bytes.length);
    return page(reading.inode, lines, end, start + from);
  }

  const first = start === 0 ? 0 : newline + 1;
  let to = bytes.length;
  while (to > first && lines.length < reading.limit) {
    // The newline that ends the line before; the one at `to - 1` ends this line.
    const before = to < 2 ? -1 : bytes.lastIndexOf(NEWLINE, to - 2);
    const from = Math.max(first, before + 1);
    take(from, to);
    to = from;
  }
  return page(reading.inode, lines, end, start + to);
}

/** Where the last whole line ends; the end of the file when the unfinished one is over 1 MB. */
async function lastEnd(reading: Reading, size: number): Promise<number | Failure> {
  const start = Math.max(0, size - WINDOW - 1);
  const read = await reading.read(start, size - start);
  if (!read.ok) return read;
  const newline = read.bytes.lastIndexOf(NEWLINE);
  if (newline >= 0) return start + newline + 1;
  return read.bytes.length > WINDOW ? size : 0;
}

function page(inode: number, lines: LogLine[], newest: number, oldest: number): LogRead {
  const cursor = (offset: number): LogCursor => `${String(inode)}:${String(offset)}`;
  return {
    ok: true,
    page: {
      lines,
      cursor: cursor(newest),
      ...(oldest === 0 ? {} : { older: cursor(oldest) }),
    },
  };
}

/** The offset of a cursor of this file, `<inode>:<offset>`. */
function offsetOf(cursor: LogCursor, inode: number): number | undefined {
  const match = /^(\d+):(\d+)$/.exec(cursor);
  return match === null || Number(match[1]) !== inode ? undefined : Number(match[2]);
}

function invalid(cursor: LogCursor): Failure {
  return { ok: false, kind: 'cursor-invalid', detail: `the cursor ${cursor} is no longer valid` };
}

function passes(line: LogLine, { minLevel, instanceId }: LogQuery): boolean {
  if (instanceId !== undefined && line.instanceId !== instanceId) return false;
  if (minLevel === undefined) return true;
  return line.level !== undefined && LEVELS.indexOf(line.level) >= LEVELS.indexOf(minLevel);
}

/** A byte inside a UTF-8 character, where a piece must not be cut. */
function isContinuation(byte: number | undefined): boolean {
  return byte !== undefined && (byte & 0xc0) === 0x80;
}
