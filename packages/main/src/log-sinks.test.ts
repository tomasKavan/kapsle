import type { WriteStream } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { Level } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { LogMessage } from './log-message.js';
import { createLogSinks, type LogSinks, type LogSource } from './log-sinks.js';

/** The file streams the sinks opened, so that a test can make a later write fail. */
const opened = vi.hoisted((): WriteStream[] => []);

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<{ createWriteStream: (...args: unknown[]) => WriteStream }>();
  return {
    ...fs,
    createWriteStream: (...args: unknown[]) => {
      const stream = fs.createWriteStream(...args);
      opened.push(stream);
      return stream;
    },
  };
});

const Line = z.record(z.string(), z.unknown());
type Line = z.infer<typeof Line>;

const LEVELS: readonly Level[] = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'];

let dir: string;
let file: string;
let out: string;
let sinks: LogSinks;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kapsle-log-'));
  file = join(dir, 'kapsle.log');
  out = '';
  opened.length = 0;
  const stdout = new Writable({
    write(chunk: Buffer | string, _encoding, done) {
      out += chunk.toString();
      done();
    },
  });
  sinks = createLogSinks({ stdout });
});

afterEach(async () => {
  vi.useRealTimers();
  try {
    await sinks.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** Every line is terminated and holds one JSON object. */
const parse = (text: string): Line[] => {
  if (text === '') return [];
  expect(text.endsWith('\n')).toBe(true);
  return text
    .slice(0, -1)
    .split('\n')
    .map((line) => Line.parse(JSON.parse(line)));
};

const stdoutLines = async (): Promise<Line[]> => {
  await sinks.flush();
  return parse(out);
};

const fileText = async (path = file): Promise<string> => {
  await sinks.flush();
  return readFile(path, 'utf8');
};

const fileLines = async (path = file): Promise<Line[]> => parse(await fileText(path));

const msgs = (lines: readonly Line[]): unknown[] => lines.map((line) => line['msg']);

const message = (msg: string, extra: Partial<LogMessage> = {}): LogMessage => ({
  level: 'info',
  msg,
  fields: {},
  ...extra,
});

const source: LogSource = { instanceId: 'ext1', placement: 'worker_thread' };

describe('sinks', () => {
  it('[07 §3.3] stdout gets one JSON object per line', async () => {
    sinks.log.info('first');
    sinks.log.info('two\nrows', { text: 'a\nb' });
    sinks.write(source, message('third'));

    const lines = await stdoutLines();

    expect(msgs(lines)).toEqual(['first', 'two\nrows', 'third']);
  });

  it('[07 §3.3.1] before any config: stdout only, at level info', async () => {
    sinks.log.trace('trace');
    sinks.log.debug('debug');
    sinks.write(source, message('debug of an instance', { level: 'debug' }));
    sinks.log.info('info');
    sinks.write(source, message('info of an instance'));

    expect(msgs(await stdoutLines())).toEqual(['info', 'info of an instance']);
  });

  it('[07 §3.3.1] a logger and a child made before the reconfigure write to the file', async () => {
    const log = sinks.log;
    const child = log.child({ correlationId: 'c1' });

    await sinks.reconfigure({ level: 'info', file, pretty: false });
    log.info('parent');
    child.info('child');
    sinks.write(source, message('instance'));

    expect(msgs(await fileLines())).toEqual(['parent', 'child', 'instance']);
  });

  it('[07 §3.3.1] lines written before the reconfigure are not in the file', async () => {
    sinks.log.info('before');
    await sinks.reconfigure({ level: 'info', file, pretty: false });
    sinks.log.info('after');

    expect(msgs(await fileLines())).toEqual(['after']);
    expect(msgs(await stdoutLines())).toEqual(['before', 'after']);
  });

  it('[07 §3.3] a lower configured level applies to stdout and file', async () => {
    const child = sinks.log.child({});

    await sinks.reconfigure({ level: 'trace', file, pretty: false });
    sinks.log.trace('main');
    child.trace('child');
    sinks.write(source, message('instance', { level: 'trace' }));

    const expected = ['main', 'child', 'instance'];
    expect(msgs(await stdoutLines())).toEqual(expected);
    expect(msgs(await fileLines())).toEqual(expected);
  });

  it('[07 §3.3] a higher configured level applies to stdout and file', async () => {
    const child = sinks.log.child({});

    await sinks.reconfigure({ level: 'error', file, pretty: false });
    sinks.log.warn('main warn');
    child.info('child info');
    sinks.write(source, message('instance warn', { level: 'warn' }));
    sinks.log.error('main error');
    sinks.write(source, message('instance fatal', { level: 'fatal' }));

    const expected = ['main error', 'instance fatal'];
    expect(msgs(await stdoutLines())).toEqual(expected);
    expect(msgs(await fileLines())).toEqual(expected);
  });

  it('[07 §3.3] with a file, every line goes to stdout and to the file', async () => {
    await sinks.reconfigure({ level: 'info', file, pretty: false });
    sinks.log.info('main');
    sinks.write(source, message('instance'));

    expect(msgs(await stdoutLines())).toEqual(['main', 'instance']);
    expect(msgs(await fileLines())).toEqual(['main', 'instance']);
  });

  it('[07 §3.3] an existing file is appended to', async () => {
    await writeFile(file, '{"msg":"from the last run"}\n');

    await sinks.reconfigure({ level: 'info', file, pretty: false });
    sinks.log.info('new');

    expect(msgs(await fileLines())).toEqual(['from the last run', 'new']);
  });

  it('[07 §3.3] a file that cannot be opened rejects and stdout keeps working', async () => {
    // A directory cannot be opened as a file.
    await expect(sinks.reconfigure({ level: 'trace', file: dir, pretty: false })).rejects.toThrow();
    sinks.log.debug('debug');
    sinks.log.info('info');

    expect(msgs(await stdoutLines())).toEqual(['info']);
  });

  it('[07 §3.3] a write error on the open file is logged, stdout goes on without it', async () => {
    await sinks.reconfigure({ level: 'info', file, pretty: false });
    sinks.log.info('before');
    await sinks.flush();
    const [stream] = opened;
    if (stream === undefined) throw new Error('no file stream was opened');

    const closed = new Promise<void>((resolve) => stream.once('close', resolve));
    stream.destroy(new Error('no space left on device'));
    await closed;
    sinks.log.info('after');

    const lines = await stdoutLines();
    expect(msgs(lines)).toEqual(['before', 'log file failed', 'after']);
    expect(lines[1]).toMatchObject({
      level: 'error',
      path: file,
      err: { message: 'no space left on device' },
    });
    expect(msgs(await fileLines())).toEqual(['before']);
  });

  it('[07 §3.3] a failed reconfigure keeps the former file', async () => {
    await sinks.reconfigure({ level: 'info', file, pretty: false });

    await expect(sinks.reconfigure({ level: 'info', file: dir, pretty: false })).rejects.toThrow();
    sinks.log.info('still here');

    expect(msgs(await fileLines())).toEqual(['still here']);
  });

  it('[02 §7.1] a second reconfigure changes the level at once', async () => {
    await sinks.reconfigure({ level: 'debug', file, pretty: false });
    sinks.log.debug('debug on');
    await sinks.reconfigure({ level: 'warn', file, pretty: false });
    sinks.log.info('info off');
    sinks.log.warn('warn on');

    expect(msgs(await stdoutLines())).toEqual(['debug on', 'warn on']);
    expect(msgs(await fileLines())).toEqual(['debug on', 'warn on']);
  });

  it('[02 §7.1] a second reconfigure changes the file', async () => {
    const next = join(dir, 'next.log');

    await sinks.reconfigure({ level: 'info', file, pretty: false });
    sinks.log.info('old file');
    await sinks.reconfigure({ level: 'info', file: next, pretty: false });
    sinks.log.info('new file');

    expect(msgs(await fileLines())).toEqual(['old file']);
    expect(msgs(await fileLines(next))).toEqual(['new file']);
  });

  it('[02 §7.1] a second reconfigure drops the file', async () => {
    await sinks.reconfigure({ level: 'info', file, pretty: false });
    sinks.log.info('with file');
    await sinks.reconfigure({ level: 'info', pretty: false });
    sinks.log.info('without file');

    expect(msgs(await fileLines())).toEqual(['with file']);
    expect(msgs(await stdoutLines())).toEqual(['with file', 'without file']);
  });

  it('[07 §3.4] file and stdout carry the same line', async () => {
    await sinks.reconfigure({ level: 'info', file, pretty: false });
    sinks.log.child({ correlationId: 'c1' }).error('main', new Error('boom'), { unit: 3 });
    sinks.write(source, message('instance', { fields: { unit: 4 } }));

    await sinks.flush();
    expect(parse(out)).toHaveLength(2);
    expect(await fileText()).toBe(out);
  });

  it('[07 §3.4] pretty: stdout is readable text, the file stays NDJSON', async () => {
    await sinks.reconfigure({ level: 'info', file, pretty: true });
    sinks.log.info('main line');
    sinks.write(source, message('instance line'));

    expect(msgs(await fileLines())).toEqual(['main line', 'instance line']);
    await sinks.flush();
    expect(out).toContain('main line');
    expect(out).toContain('instance line');
    for (const line of out.split('\n').filter((l) => l !== '')) {
      expect(() => void JSON.parse(line)).toThrow();
    }
  });
});

describe('fields', () => {
  it('[07 §3.5] every line has time, level by name and msg', async () => {
    const now = new Date('2026-03-04T05:06:07.008Z');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);

    sinks.log.info('main');
    sinks.write(source, message('instance', { level: 'warn' }));

    const lines = await stdoutLines();
    expect(lines).toMatchObject([
      { level: 'info', msg: 'main' },
      { level: 'warn', msg: 'instance' },
    ]);
    for (const line of lines) {
      expect(z.coerce.date().parse(line['time'])).toEqual(now);
    }
  });

  it.each(['worker_thread', 'child_process'] as const)(
    '[07 §3.5] a line of an instance has instanceId and placement (%s)',
    async (placement) => {
      sinks.write({ instanceId: 'ext1', placement }, message('instance'));

      expect(await stdoutLines()).toMatchObject([{ instanceId: 'ext1', placement }]);
    },
  );

  it('[07 §3.5] a line of main has no instanceId', async () => {
    sinks.write(source, message('instance'));
    sinks.log.info('main');
    sinks.log.child({ correlationId: 'c1' }).info('child of main');

    const lines = await stdoutLines();
    expect(lines).toHaveLength(3);
    expect(lines[1]).not.toHaveProperty('instanceId');
    expect(lines[2]).not.toHaveProperty('instanceId');
  });

  it("[07 §3.5] an instance's own fields do not override instanceId and placement", async () => {
    sinks.write(source, message('spoof', { fields: { instanceId: 'kv', placement: 'mine' } }));

    expect(await stdoutLines()).toMatchObject([source]);
    // One key each: a reader must not depend on which duplicate wins.
    expect(out.match(/"instanceId"/g)).toHaveLength(1);
    expect(out.match(/"placement"/g)).toHaveLength(1);
  });

  it('[07 §3.5] the fields of a call are on the line, not inside msg', async () => {
    sinks.log.info('main', { unit: 3 });
    sinks.write(source, message('instance', { fields: { unit: 4 } }));

    expect(await stdoutLines()).toMatchObject([
      { msg: 'main', unit: 3 },
      { msg: 'instance', unit: 4 },
    ]);
  });

  it('[07 §3.5] correlationId of a child is on every line of that child', async () => {
    const child = sinks.log.child({ correlationId: 'c1' });
    child.info('one');
    child.warn('two', { unit: 1 });
    child.child({ step: 2 }).error('three');
    sinks.log.info('parent');

    const lines = await stdoutLines();
    expect(lines.map((line) => line['correlationId'])).toEqual(['c1', 'c1', 'c1', undefined]);
    expect(lines[2]).toMatchObject({ step: 2 });
  });

  it.each(['error', 'fatal'] as const)(
    '[07 §3.5] %s with an Error gives err with message and stack',
    async (level) => {
      const error = new Error('boom');

      sinks.log[level]('main', error, { unit: 3 });

      expect(await stdoutLines()).toMatchObject([
        { level, msg: 'main', unit: 3, err: { message: 'boom', stack: error.stack } },
      ]);
    },
  );

  it('[07 §3.5] the serialized err of an instance is on the line', async () => {
    const err = { type: 'Error', message: 'boom', stack: 'Error: boom\n    at x' };

    sinks.write(source, message('instance', { level: 'error', err }));

    expect(await stdoutLines()).toMatchObject([{ err }]);
  });

  it.each([
    ['a string', 'link lost', 'link lost'],
    ['a number', 42, '42'],
  ])('[07 §3.5] err that is %s is kept in err', async (_what, thrown, text) => {
    sinks.log.error('main', thrown);

    const [line] = await stdoutLines();
    expect(JSON.stringify(line?.['err'])).toContain(text);
  });

  it('[07 §3.5] err that is a plain object keeps its properties', async () => {
    sinks.log.fatal('main', { code: 'E_BUS', unit: 3 });

    expect(await stdoutLines()).toMatchObject([{ err: { code: 'E_BUS', unit: 3 } }]);
  });

  it('[07 §3.5] an Error passed as a field keeps message and stack', async () => {
    const error = new Error('boom');
    const cause = { message: 'boom', stack: error.stack };

    sinks.log.warn('call', { cause: error });
    sinks.log.child({ cause: error }).info('child');

    expect(await stdoutLines()).toMatchObject([{ cause }, { cause }]);
  });

  it('[07 §3.5] fields named level, time and msg are written as field.<name>', async () => {
    const fields = { level: 'high', time: 'noon', msg: 'mine' };

    sinks.log.info('main', fields);
    sinks.write(source, message('instance', { fields }));

    const renamed = { 'field.level': 'high', 'field.time': 'noon', 'field.msg': 'mine' };
    const lines = await stdoutLines();
    expect(lines).toHaveLength(2);
    // `toHaveProperty` would read a dot as a path, so the whole line is matched.
    expect(lines).toMatchObject([
      { level: 'info', msg: 'main', ...renamed },
      { level: 'info', msg: 'instance', ...renamed },
    ]);
    for (const line of lines) expect(line['time']).not.toBe('noon');
    // One key each per line: a reader must not depend on which duplicate wins.
    for (const key of [/"level":/g, /"time":/g, /"msg":/g]) {
      expect(out.match(key)).toHaveLength(2);
    }
  });

  it('[07 §3.5] a renamed field does not replace a field of that name', async () => {
    sinks.log.info('main', { msg: 'first', 'field.msg': 'second' });

    const [line] = await stdoutLines();
    expect(line?.['msg']).toBe('main');
    expect(Object.values(line ?? {})).toEqual(expect.arrayContaining(['first', 'second']));
  });

  it('[07 §3.5] a field named err next to a real err is written as field.err', async () => {
    sinks.log.error('main', new Error('boom'), { err: 'mine' });

    expect(await stdoutLines()).toMatchObject([{ err: { message: 'boom' }, 'field.err': 'mine' }]);
    expect(out.match(/"err":/g)).toHaveLength(1);
  });

  it('[07 §3.2] an err that JSON cannot hold does not throw into the caller', async () => {
    expect(() => {
      sinks.log.error('bigint', 10n);
    }).not.toThrow();
    sinks.log.info('next');

    expect(msgs(await stdoutLines())).toContain('next');
  });

  it('[07 §3.2] a field whose getter throws does not throw into the caller', async () => {
    const fields = {
      get broken(): never {
        throw new Error('getter');
      },
    };

    expect(() => {
      sinks.log.info('getter', fields);
    }).not.toThrow();
    sinks.log.info('next');

    expect(msgs(await stdoutLines())).toContain('next');
  });

  it('[07 §3.6] all six levels are written under their own names', async () => {
    await sinks.reconfigure({ level: 'trace', pretty: false });

    for (const level of LEVELS) sinks.log[level](level);
    for (const level of LEVELS) sinks.write(source, message(level, { level }));

    const lines = await stdoutLines();
    expect(lines.map((line) => line['level'])).toEqual([...LEVELS, ...LEVELS]);
    expect(msgs(lines)).toEqual([...LEVELS, ...LEVELS]);
  });
});
