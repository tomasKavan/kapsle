import { describe, expect, it } from 'vitest';

import { SystemLoad } from './system-load.js';
import {
  boot,
  emitted,
  goodHost,
  LOADAVG,
  MEMINFO,
  outcome,
  pass,
  read,
  STATFS,
  type Booted,
} from './testing/system-fixtures.js';

const load = async (booted: Booted) => SystemLoad.codec.decode(await read(booted, 'load'));

const mounts = async (booted: Booted) =>
  (await load(booted)).storage.map((entry) => entry.mount).sort();

/** The mounts `statfs` was asked for, in order. */
const asked = (booted: Booted) =>
  booted.host.calls.flatMap((call) => (call.op === 'statfs' ? [call.path] : []));

describe('load', () => {
  it('[17 §4] cpu has load1, load5 and load15 of /proc/loadavg', async () => {
    const booted = await boot();

    expect(await load(booted)).toMatchObject({
      cpu: { load1: 0.5, load5: 0.25, load15: 0.125 },
    });
  });

  it('[17 §4] ram: free is MemAvailable and used is total less free', async () => {
    const booted = await boot();

    expect(await load(booted)).toMatchObject({
      ram: { totalKb: 1000, freeKb: 600, usedKb: 400 },
    });
  });

  it('[17 §4] storage counts as df does', async () => {
    const booted = await boot();

    expect((await load(booted)).storage).toContainEqual({
      mount: '/',
      device: '/dev/root',
      fsType: 'ext4',
      totalKb: 4000,
      freeKb: 1000,
      usedKb: 2800,
    });
  });

  it('[17 §4] storage kB are rounded down', async () => {
    const host = goodHost();
    host.setStatfs('/', { bsize: 512, blocks: 5, bfree: 2, bavail: 1 });

    expect((await load(await boot(host))).storage).toContainEqual(
      expect.objectContaining({ mount: '/', totalKb: 2, usedKb: 1, freeKb: 0 }),
    );
  });

  it('[17 §4] has one entry per mount of /proc/mounts', async () => {
    const booted = await boot();
    const { storage } = await load(booted);

    expect(storage).toHaveLength(3);
    expect(storage).toContainEqual(
      expect.objectContaining({ mount: '/run', device: 'tmpfs', fsType: 'tmpfs' }),
    );
    expect(storage).toContainEqual(
      expect.objectContaining({ mount: '/data', device: '/dev/mmcblk0p3', fsType: 'ext4' }),
    );
  });

  it('[17 §4] a mount that disappears drops out at the next scan', async () => {
    const booted = await boot();

    booted.host.setFile('/proc/mounts', '/dev/root / ext4 rw 0 0\n');
    await pass(booted, 5_000);

    expect(await mounts(booted)).toEqual(['/']);
  });

  it('[17 §4] a mount whose statfs fails is left out, the others stay', async () => {
    const host = goodHost();
    host.setStatfs('/run', undefined);
    const booted = await boot(host);

    expect(await mounts(booted)).toEqual(['/', '/data']);
  });

  it('[17 §4] a mount whose statfs takes over 2 s is left out, the others stay', async () => {
    const host = goodHost();
    host.hang('statfs', '/run');
    const booted = await boot(host);

    expect(await mounts(booted)).toEqual(['/', '/data']);
  });

  it('[17 §4] mounts are asked one after another, in the order of /proc/mounts', async () => {
    const booted = await boot();
    booted.host.hang('statfs', '/');
    const before = asked(booted).length;

    await pass(booted, 5_000);
    expect(asked(booted).slice(before)).toEqual(['/']);

    await pass(booted, 2_000);
    expect(asked(booted).slice(before)).toEqual(['/', '/run', '/data']);
  });

  it('[17 §4] a hanging mount is asked once over several scans', async () => {
    const host = goodHost();
    host.hang('statfs', '/run');
    const booted = await boot(host);

    await pass(booted, 20_000);

    expect(asked(booted).filter((path) => path === '/run')).toHaveLength(1);
    expect(await mounts(booted)).toEqual(['/', '/data']);
  });

  it('[17 §4] a mount is asked and listed again after its call returns', async () => {
    const host = goodHost();
    const release = host.hang('statfs', '/run');
    const booted = await boot(host);
    await pass(booted, 10_000);

    release();
    await pass(booted, 10_000);

    expect(asked(booted).filter((path) => path === '/run').length).toBeGreaterThan(1);
    expect(await mounts(booted)).toEqual(['/', '/data', '/run']);
  });

  it('[17 §4] while 2 calls hang no further mount is asked, cpu and ram still update', async () => {
    const host = goodHost();
    const table = ['/dev/root /', 'a /a', 'b /b', 'c /c'];
    host.setFile('/proc/mounts', table.map((entry) => `${entry} ext4 rw 0 0\n`).join(''));
    for (const mount of ['/a', '/b', '/c']) host.setStatfs(mount, STATFS);
    host.hang('statfs', '/a');
    host.hang('statfs', '/b');
    const booted = await boot(host);

    // The scan in which the second call hangs keeps what it has read.
    expect(await mounts(booted)).toEqual(['/']);
    expect(asked(booted)).toEqual(['/', '/a', '/b']);

    host.setFile('/proc/loadavg', LOADAVG.replace('0.50', '2'));
    host.setFile('/proc/meminfo', MEMINFO.replace('600', '700'));
    await pass(booted, 20_000);

    expect(asked(booted)).toEqual(['/', '/a', '/b']);
    expect(await load(booted)).toMatchObject({
      cpu: { load1: 2 },
      ram: { freeKb: 700 },
      storage: [],
    });
  });
});

describe('load after a failed scan', () => {
  it('[17 §2] good, then malformed: unreachable, and network still answers', async () => {
    const booted = await boot();
    expect(await outcome(booted, 'load')).toBe('ok');

    booted.host.setFile('/proc/meminfo', 'garbage\n');
    await pass(booted, 5_000);

    expect(await outcome(booted, 'load')).toBe('unreachable');
    expect(await read(booted, '$unreachable')).toEqual(['load']);
    expect(await outcome(booted, 'network')).toBe('ok');
  });

  it('[17 §2] good again: GET has the new value, which is emitted', async () => {
    const booted = await boot();
    booted.host.setFile('/proc/meminfo', 'garbage\n');
    await pass(booted, 5_000);
    const before = emitted(booted, 'load').length;

    booted.host.setFile('/proc/meminfo', MEMINFO.replace('600', '700'));
    await pass(booted, 5_000);

    const value = { ram: { freeKb: 700, usedKb: 300 } };
    expect(await load(booted)).toMatchObject(value);
    expect(emitted(booted, 'load').length).toBeGreaterThan(before);
    expect(emitted(booted, 'load').at(-1)).toMatchObject(value);
    expect(await read(booted, '$unreachable')).toEqual([]);
  });
});
