import { describe, expect, it } from 'vitest';

import { file, LOG_PATH, page, pinoLine, source, sources, texts } from './testing/log-fixtures.js';
import {
  body,
  boot,
  call,
  describePlugin,
  failure,
  goodHost,
  reload,
  type Booted,
} from './testing/system-fixtures.js';

const DAEMON = '/var/log/kapsle.log';

const daemonLogFile = () => DAEMON;

const refs = async (booted: Booted) =>
  body(await call(booted, '$refs', { type: 'system.logSource' }));

const choice = (id: string) => ({ id, label: id });

/** The config of a body, as `main` decodes and checks it (02 §7). */
async function checked(ids: readonly string[]) {
  const descriptor = await describePlugin();
  const wire = { log: { sources: ids.map((id) => ({ id, kind: 'file', path: LOG_PATH })) } };
  if (!descriptor.config.codec.validate(wire)) return { accepted: false };
  const config = descriptor.config.codec.decode(wire);
  return { accepted: (descriptor.rules?.(config, []) ?? []).length === 0 };
}

describe('log sources: kapsle', () => {
  it('[17 §10] kapsle exists without config and is parsed as pino', async () => {
    const host = goodHost();
    host.setFile(DAEMON, file([pinoLine('started')]));
    const booted = await boot(host, {}, { daemonLogFile });

    const { lines } = await page(booted, { source: 'kapsle' });

    expect(lines).toMatchObject([{ text: 'started', level: 'info' }]);
  });

  it('[17 §10] kapsle follows a changed ctx.daemonLogFile()', async () => {
    const host = goodHost();
    host.setFile(DAEMON, file([pinoLine('old')]));
    host.setFile('/tmp/next.log', file([pinoLine('new')]));
    const daemon = { path: DAEMON };
    const booted = await boot(host, {}, { daemonLogFile: () => daemon.path });
    expect(texts(await page(booted, { source: 'kapsle' }))).toEqual(['old']);

    daemon.path = '/tmp/next.log';

    expect(texts(await page(booted, { source: 'kapsle' }))).toEqual(['new']);
  });

  it('[17 §10] without a daemon log file: source-not-found, and $refs does not list it', async () => {
    const booted = await boot(goodHost(), sources(source('app', LOG_PATH)));

    expect(failure(await call(booted, 'log', { source: 'kapsle' }))).toBe('source-not-found');
    expect(await refs(booted)).toEqual([choice('app')]);
  });

  it('[17 §10] a configured source with id kapsle is refused', async () => {
    expect((await checked(['app'])).accepted).toBe(true);
    expect((await checked(['app', 'kapsle'])).accepted).toBe(false);
  });
});

describe('log sources: list', () => {
  it('[17 §10] $refs system.logSource lists every source, kapsle first, ids as labels', async () => {
    const config = sources(source('zeta', '/var/log/z.log'), source('app', LOG_PATH));
    const booted = await boot(goodHost(), config, { daemonLogFile });

    expect(await refs(booted)).toEqual([choice('kapsle'), choice('zeta'), choice('app')]);
  });

  it('[17 §7.1] a reload changes the list of sources', async () => {
    const host = goodHost();
    host.setFile('/var/log/new.log', 'a line\n');
    const booted = await boot(host, sources(source('old', LOG_PATH)), { daemonLogFile });

    await reload(booted, sources(source('new', '/var/log/new.log')));

    expect(await refs(booted)).toEqual([choice('kapsle'), choice('new')]);
    expect(texts(await page(booted, { source: 'new' }))).toEqual(['a line']);
    expect(failure(await call(booted, 'log', { source: 'old' }))).toBe('source-not-found');
  });
});
