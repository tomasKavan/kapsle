import { createKit, isDriverKitIntrospection } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { logDevice } from './system-devices.js';
import { LogQuery } from './system-log.js';
import {
  back,
  file,
  forth,
  LOG_PATH,
  page,
  pinoLine,
  source,
  sources,
  texts,
} from './testing/log-fixtures.js';
import {
  boot,
  call,
  describePlugin,
  failure,
  goodHost,
  member,
  read,
  type Booted,
} from './testing/system-fixtures.js';

const MB = 1_048_576;

/** A driver with the source `app` over a file of `content`. */
async function bootLog(content: string, parse = 'none'): Promise<Booted> {
  const host = goodHost();
  host.setFile(LOG_PATH, content);
  return boot(host, sources(source('app', LOG_PATH, parse)));
}

const app = { source: 'app' };

/** `line-1` … `line-n`, or from `first` on. */
const numbered = (n: number, first = 1): string[] =>
  Array.from({ length: n }, (_, i) => `line-${String(first + i)}`);

/** 3.5 MB of lines of 10 kB, so that a page ends in the middle of one. */
const LONG = Array.from(
  { length: 350 },
  (_, i) => `${String(i).padStart(4, '0')} ${'x'.repeat(9_995)}`,
);

/** 3.5 MB of pino info lines of 1 kB. */
const NOISE = Array.from({ length: 3_500 }, (_, i) =>
  pinoLine(`info ${String(i)} ${'x'.repeat(950)}`),
);

const size = (lines: readonly string[]): number =>
  lines.reduce((sum, line) => sum + Buffer.byteLength(line), 0);

describe('log: the method', () => {
  it('[17 §7] effect none, access manage, no path argument, the two errorKinds', async () => {
    const method = (await logDevice(createKit('device'))).fields['@'];
    expect([...(method.errorKinds ?? [])].sort()).toEqual(['cursor-invalid', 'source-not-found']);
    expect(Object.keys(member(LogQuery.schema, 'fields') ?? {}).sort()).toEqual([
      'before',
      'instanceId',
      'limit',
      'minLevel',
      'since',
      'source',
    ]);

    const introspection = await read(await boot(), '$introspect');
    if (!isDriverKitIntrospection(introspection)) throw new Error('not an introspection');
    const kind = introspection.devices.find((device) => device.tail === 'log')?.kind ?? '';
    expect(introspection.kinds[kind]?.fields['@']).toMatchObject({
      shape: 'method',
      effect: 'none',
      access: { call: 'manage' },
    });
  });
});

describe('log: pages', () => {
  it('[17 §10] without since and before: the last limit lines, oldest first', async () => {
    const booted = await bootLog(file(numbered(10)));

    expect(texts(await page(booted, { ...app, limit: 3 }))).toEqual(numbered(3, 8));
  });

  it('[17 §10] the default limit is 200', async () => {
    const booted = await bootLog(file(numbered(250)));

    const result = await page(booted, app);

    expect(texts(result)).toEqual(numbered(200, 51));
    expect(result.older).toBeDefined();
  });

  it('[17 §1] a page never has more than 200 lines, also when more are asked for', async () => {
    const booted = await bootLog(file(numbered(1)));
    const { cursor } = await page(booted, app);
    booted.host.setFile(LOG_PATH, file(numbered(450)));

    expect(texts(await page(booted, { ...app, limit: 500 }))).toEqual(numbered(200, 251));
    expect(texts(await page(booted, { ...app, limit: 500, since: cursor }))).toEqual(
      numbered(200, 2),
    );
  });

  it('[17 §10] since = cursor gives only the new lines, at most limit, and continues', async () => {
    const booted = await bootLog(file(numbered(5)));
    const first = await page(booted, app);

    const idle = await page(booted, { ...app, since: first.cursor });
    expect(idle.lines).toEqual([]);

    booted.host.setFile(LOG_PATH, file(numbered(8)));
    const next = await page(booted, { ...app, since: idle.cursor, limit: 2 });
    expect(texts(next)).toEqual(numbered(2, 6));
    expect(texts(await page(booted, { ...app, since: next.cursor, limit: 2 }))).toEqual(['line-8']);
  });

  it('[17 §10] before pages back to the start, where older is absent', async () => {
    const booted = await bootLog(file(numbered(25)));

    const pages = await back(booted, { ...app, limit: 10 });

    expect(pages.map(texts)).toEqual([numbered(10, 16), numbered(10, 6), numbered(5)]);
    expect(pages.at(-1)?.older).toBeUndefined();
  });
});

describe('log: lines', () => {
  it('[17 §10] a pino line yields time, msg as text, level, instance and correlation', async () => {
    const line = pinoLine('started', 'warn', { instanceId: 'ext1', correlationId: 'c1' });
    const booted = await bootLog(file([line]), 'pino');

    const [first] = (await page(booted, app)).lines;

    expect(first).toMatchObject({
      // a timestamp crosses the wire as whole seconds (06 §2)
      time: new Date('2026-01-02T03:04:05Z'),
      text: 'started',
      level: 'warn',
      instanceId: 'ext1',
      correlationId: 'c1',
    });
  });

  it('[17 §7] the rest of a pino line is in fields', async () => {
    const err = { type: 'Error', message: 'boom', stack: 'Error: boom\n    at x' };
    const rest = { placement: 'worker_thread', err, unit: 3 };
    const line = pinoLine('failed', 'error', { instanceId: 'ext1', correlationId: 'c1', ...rest });
    const booted = await bootLog(file([line]), 'pino');

    const [first] = (await page(booted, app)).lines;

    expect(first?.fields).toEqual(rest);
  });

  it('[17 §10] a malformed line of a pino source stays raw, without time, never dropped', async () => {
    const raw = ['Segmentation fault', '{"level":"info",'];
    const booted = await bootLog(file([...raw, pinoLine('ok')]), 'pino');

    const { lines } = await page(booted, app);

    expect(lines.map((line) => line.text)).toEqual([...raw, 'ok']);
    for (const line of lines.slice(0, 2)) {
      expect(line.time).toBeUndefined();
      expect(line.level).toBeUndefined();
    }
  });

  it('[17 §7] with parse none the raw line is text, without time and level', async () => {
    const raw = pinoLine('not parsed', 'error', { instanceId: 'ext1' });
    const host = goodHost();
    host.setFile(LOG_PATH, file([raw]));
    // Left out of the config, `parse` is `none`.
    const { codec } = (await describePlugin()).config;
    const wire = { log: { sources: [{ id: 'app', kind: 'file', path: LOG_PATH }] } };
    const booted = await boot(host, codec.decode(wire));

    const [first] = (await page(booted, app)).lines;

    expect(first).toEqual({ text: raw });
  });
});

describe('log: filters', () => {
  const info = (n: number) => Array.from({ length: n }, () => pinoLine('noise'));

  it('[17 §10] minLevel filters before limit counts', async () => {
    const lines = [pinoLine('first', 'warn'), ...info(5), pinoLine('second', 'error'), ...info(5)];
    const booted = await bootLog(file(lines), 'pino');

    const result = await page(booted, { ...app, minLevel: 'warn', limit: 2 });

    expect(texts(result)).toEqual(['first', 'second']);
  });

  it('[17 §10] a line without a level passes only when minLevel is absent', async () => {
    const booted = await bootLog(file(['raw', pinoLine('traced', 'trace')]), 'pino');

    expect(texts(await page(booted, app))).toEqual(['raw', 'traced']);
    expect(texts(await page(booted, { ...app, minLevel: 'trace' }))).toEqual(['traced']);
  });

  it('[17 §10] instanceId filters before limit counts', async () => {
    const of = (instanceId: string, msg: string) => pinoLine(msg, 'info', { instanceId });
    const lines = [of('a', 'one'), of('b', 'x'), of('a', 'two'), of('b', 'y'), pinoLine('main')];
    const booted = await bootLog(file(lines), 'pino');

    const result = await page(booted, { ...app, instanceId: 'a', limit: 2 });

    expect(texts(result)).toEqual(['one', 'two']);
  });
});

describe('log: the 1 MB of a page', () => {
  it('[17 §10] older leads to every line exactly once', async () => {
    const booted = await bootLog(file(LONG));

    const pages = await back(booted, app);

    for (const each of pages) expect(size(texts(each))).toBeLessThanOrEqual(MB);
    expect(pages.length).toBeGreaterThanOrEqual(4);
    expect([...pages].reverse().flatMap(texts)).toEqual(LONG);
    for (const made of booted.host.calls) {
      if ('maxBytes' in made && made.path === LOG_PATH) {
        expect(made.maxBytes).toBeLessThanOrEqual(MB + 1);
      }
    }
  });

  it('[17 §10] a page without a line leads on with older', async () => {
    const booted = await bootLog(file([pinoLine('the warning', 'warn'), ...NOISE]), 'pino');

    const pages = await back(booted, { ...app, minLevel: 'warn' });

    expect(pages[0]?.lines).toEqual([]);
    expect(pages.length).toBeGreaterThanOrEqual(4);
    expect(pages.flatMap(texts)).toEqual(['the warning']);
  });

  it('[17 §10] cursor leads to every line exactly once', async () => {
    const booted = await bootLog(file(['start']));
    const { cursor } = await page(booted, app);
    booted.host.setFile(LOG_PATH, file(['start', ...LONG]));

    const pages = await forth(booted, app, cursor);

    for (const each of pages) expect(size(texts(each))).toBeLessThanOrEqual(MB);
    expect(pages.flatMap(texts)).toEqual(LONG);
  });

  it('[17 §10] a page without a line leads on with cursor', async () => {
    const booted = await bootLog(file([pinoLine('start')]), 'pino');
    const { cursor } = await page(booted, app);
    const lines = [pinoLine('start'), ...NOISE, pinoLine('the warning', 'warn')];
    booted.host.setFile(LOG_PATH, file(lines));

    const pages = await forth(booted, { ...app, minLevel: 'warn' }, cursor);

    expect(pages[0]?.lines).toEqual([]);
    expect(pages.flatMap(texts)).toEqual(['the warning']);
  });

  it('[17 §10] an unfinished last line comes once it has its newline', async () => {
    const booted = await bootLog('one\ntwo\nthr');
    const first = await page(booted, app);
    expect(texts(first)).toEqual(['one', 'two']);

    booted.host.setFile(LOG_PATH, 'one\ntwo\nthree\n');

    expect(texts(await page(booted, { ...app, since: first.cursor }))).toEqual(['three']);
  });

  it('[17 §10] a line over 1 MB comes in raw pieces and reading goes on', async () => {
    const huge = Array.from({ length: 250_000 }, (_, i) => String(i).padStart(10, '0')).join('');
    const booted = await bootLog(file(['first']));
    const { cursor } = await page(booted, app);
    booted.host.setFile(LOG_PATH, file(['first', huge, 'last']));

    const forwards = (await forth(booted, app, cursor)).flatMap(texts);
    const backwards = [...(await back(booted, app))].reverse().flatMap(texts);

    expect(backwards[0]).toBe('first');
    for (const lines of [forwards, backwards.slice(1)]) {
      expect(lines.at(-1)).toBe('last');
      const pieces = lines.slice(0, -1);
      expect(pieces.length).toBeGreaterThan(1);
      expect(pieces.every((piece) => piece.length <= MB)).toBe(true);
      expect(pieces.join('') === huge).toBe(true);
    }
  });

  // A damaged file: over 1 MB of UTF-8 continuation bytes, so no character starts to cut at.
  const DAMAGED = 2_500_000;
  const damaged = new Uint8Array([
    ...new Uint8Array(DAMAGED).fill(0x80),
    ...new TextEncoder().encode('\nlast\n'),
  ]);

  /** Every damaged byte decodes to one U+FFFD, so none may be lost or given twice. */
  function expectWholeDamaged(lines: readonly string[]): void {
    expect(lines.at(-1)).toBe('last');
    const pieces = lines.slice(0, -1);
    expect(pieces.every((piece) => piece.length <= MB)).toBe(true);
    expect(pieces.join('') === '\uFFFD'.repeat(DAMAGED)).toBe(true);
  }

  it('[17 §7] since moves on through a line over 1 MB of UTF-8 continuation bytes', async () => {
    const booted = await bootLog('');
    const { cursor } = await page(booted, app);
    booted.host.setFile(LOG_PATH, damaged);

    expectWholeDamaged((await forth(booted, app, cursor)).flatMap(texts));
  });

  it('[17 §7] before moves on through a line over 1 MB of UTF-8 continuation bytes', async () => {
    const booted = await bootLog('');
    booted.host.setFile(LOG_PATH, damaged);

    const pages = await back(booted, app);

    expectWholeDamaged([...pages].reverse().flatMap(texts));
  });
});

describe('log: errors', () => {
  it('[17 §10] a rotated file: since and before answer cursor-invalid', async () => {
    const booted = await bootLog(file(numbered(5)));
    const { cursor, older } = await page(booted, { ...app, limit: 2 });
    booted.host.removeFile(LOG_PATH);
    booted.host.setFile(LOG_PATH, file(numbered(20)));

    expect(failure(await call(booted, 'log', { ...app, since: cursor }))).toBe('cursor-invalid');
    expect(failure(await call(booted, 'log', { ...app, before: older ?? '' }))).toBe(
      'cursor-invalid',
    );
    expect(texts(await page(booted, { ...app, limit: 1 }))).toEqual(['line-20']);
  });

  it('[17 §7] a file now shorter than the cursor offset: cursor-invalid', async () => {
    const booted = await bootLog(file(numbered(5)));
    const { cursor } = await page(booted, app);
    booted.host.setFile(LOG_PATH, file(numbered(1)));

    expect(failure(await call(booted, 'log', { ...app, since: cursor }))).toBe('cursor-invalid');
  });

  it('[17 §7] a cursor of one source used with another: cursor-invalid', async () => {
    const host = goodHost();
    host.setFile(LOG_PATH, file(numbered(5)));
    host.setFile('/var/log/other.log', file(numbered(5)));
    const config = sources(source('app', LOG_PATH), source('other', '/var/log/other.log'));
    const booted = await boot(host, config);
    const { cursor } = await page(booted, app);

    const res = await call(booted, 'log', { source: 'other', since: cursor });

    expect(failure(res)).toBe('cursor-invalid');
  });

  it('[17 §10] a source not in config: source-not-found', async () => {
    const booted = await bootLog(file(numbered(1)));

    expect(failure(await call(booted, 'log', { source: 'nope' }))).toBe('source-not-found');
    expect(failure(await call(booted, 'log', { source: LOG_PATH }))).toBe('source-not-found');
  });

  it('[17 §10] a missing file: unreachable, and $unreachable stays as it was', async () => {
    const booted = await bootLog(file(numbered(1)));
    booted.host.removeFile(LOG_PATH);

    expect(failure(await call(booted, 'log', app))).toBe('unreachable');
    expect(await read(booted, '$unreachable')).toEqual([]);
  });

  it('[17 §10] a read over 2 s: timeout', async () => {
    const booted = await bootLog(file(numbered(1)));
    booted.host.hang('readFileAt', LOG_PATH);

    expect(failure(await call(booted, 'log', app))).toBe('timeout');
    expect(booted.ctx.clock.now()).toBeLessThanOrEqual(2_100);
    expect(await read(booted, '$unreachable')).toEqual([]);
  });
});
