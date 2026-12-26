import { isDriverKitIntrospection } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { SystemNetwork } from './system-network.js';
import { FakeSystemHost } from './testing/fake-system-host.js';
import {
  boot,
  call,
  create,
  emitted,
  goodHost,
  LOADAVG,
  MEMINFO,
  OS_RELEASE,
  outcome,
  pass,
  read,
  send,
  within,
  type Booted,
} from './testing/system-fixtures.js';

const READINGS = ['info', 'load', 'network'];

/** `failed` is unreachable and alone in `$unreachable`; the other readings answer. */
async function expectOnlyUnreachable(booted: Booted, failed: string): Promise<void> {
  for (const at of READINGS) {
    expect(await outcome(booted, at), at).toBe(at === failed ? 'unreachable' : 'ok');
  }
  expect(await read(booted, '$unreachable')).toEqual([failed]);
}

/** Megabytes of lines that are valid in their file: only the length is wrong. */
const padded = (content: string, line: string): string =>
  content + line.repeat(Math.ceil(1_100_000 / line.length));

describe('endpoints', () => {
  it('[17 §2] info, load and network are bound, flat, and the table never changes', async () => {
    const booted = await boot();
    const introspect = async () => {
      const body = await read(booted, '$introspect');
      if (!isDriverKitIntrospection(body)) throw new Error('not an introspection');
      return body;
    };
    const first = await introspect();

    expect(first.devices.map((device) => device.tail)).toEqual(expect.arrayContaining(READINGS));
    expect(first).not.toHaveProperty('groups');

    booted.host.removeFile('/proc/loadavg');
    await pass(booted, 10_000);
    expect((await introspect()).generation).toEqual(first.generation);
    expect(booted.ctx.fatal).toEqual([]);
  });
});

describe('method devices', () => {
  it('[17 §2] processes and log are bound: five devices, flat, the table never changes', async () => {
    const booted = await boot();
    const introspect = async () => {
      const body = await read(booted, '$introspect');
      if (!isDriverKitIntrospection(body)) throw new Error('not an introspection');
      return body;
    };
    const first = await introspect();

    expect(first.devices.map((device) => device.tail).sort()).toEqual(
      [...READINGS, 'log', 'processes'].sort(),
    );
    expect(first).not.toHaveProperty('groups');

    await call(booted, 'processes');
    await call(booted, 'log', { source: 'nope' });
    await pass(booted, 10_000);
    expect((await introspect()).generation).toEqual(first.generation);
    expect(booted.ctx.fatal).toEqual([]);
  });

  it.each(['processes', 'log'])('[17 §8] SET on %s is refused', async (at) => {
    const booted = await boot();

    const res = await send(booted, 'SET', at, true);

    expect(res).toMatchObject({ ok: false, error: { kind: 'unsupported-method' } });
  });
});

describe('a source that cannot be read', () => {
  it.each([
    ['info', '/proc/sys/kernel/hostname'],
    ['info', '/etc/machine-id'],
    ['info', '/etc/os-release'],
    ['info', '/var/lib/dpkg/status'],
    ['info', '/proc/stat'],
    ['load', '/proc/loadavg'],
    ['load', '/proc/meminfo'],
    ['load', '/proc/mounts'],
  ])('[17 §2] missing: GET %s is unreachable without %s', async (failed, path) => {
    const host = goodHost();
    host.removeFile(path);

    await expectOnlyUnreachable(await boot(host), failed);
  });

  it('[17 §2] missing: network is unreachable without /sys/class/net', async () => {
    const host = goodHost();
    for (const name of ['lo', 'eth0']) {
      host.removeFile(`/sys/class/net/${name}/address`);
      host.removeFile(`/sys/class/net/${name}/operstate`);
    }

    await expectOnlyUnreachable(await boot(host), 'network');
  });

  it('[17 §2] missing: network is unreachable without os.networkInterfaces()', async () => {
    const host = goodHost();
    host.setNetworkInterfaces(undefined);

    await expectOnlyUnreachable(await boot(host), 'network');
  });

  it('[17 §2] configure and start succeed with every source missing', async () => {
    const host = new FakeSystemHost();
    host.setNetworkInterfaces(undefined);
    const booted = await boot(host);

    for (const at of READINGS) expect(await outcome(booted, at), at).toBe('unreachable');
    const listed = await read(booted, '$unreachable');
    expect(Array.isArray(listed) && listed.map(String).sort()).toEqual(READINGS);
    expect(booted.ctx.fatal).toEqual([]);
  });

  it.each([
    ['info', '/proc/stat', 'cpu  1 2 3 4\nbtime soon\n'],
    ['load', '/proc/loadavg', 'not a load\n'],
    ['load', '/proc/meminfo', 'MemTotal: much kB\n'],
  ])('[17 §10] malformed: GET %s is unreachable for a bad %s', async (failed, path, content) => {
    const host = goodHost();
    host.setFile(path, content);

    await expectOnlyUnreachable(await boot(host), failed);
  });

  it.each([
    ['info', '/etc/os-release', padded(OS_RELEASE, '# filler\n')],
    ['load', '/proc/meminfo', padded(MEMINFO, 'Filler:  1 kB\n')],
  ])('[17 §10] over 1 MB: GET %s is unreachable for a long %s', async (failed, path, content) => {
    const host = goodHost();
    host.setFile(path, content);

    await expectOnlyUnreachable(await boot(host), failed);
  });

  it.each([
    ['info', 'readFile', '/etc/os-release'],
    ['load', 'readFile', '/proc/meminfo'],
    ['network', 'readDir', '/sys/class/net'],
  ] as const)('[17 §10] over 2 s: GET %s is unreachable', async (failed, op, path) => {
    const host = goodHost();
    host.hang(op, path);

    await expectOnlyUnreachable(await boot(host), failed);
  });

  it('[17 §10] a source that answers within 2 s is read', async () => {
    const host = goodHost();
    const release = host.hang('readFile', '/proc/meminfo');
    const booted = await create(host);
    const started = booted.instance.configure({}).then(() => booted.instance.start());

    await pass(booted, 1_900);
    release();
    await within(booted.ctx, started);

    expect(await outcome(booted, 'load')).toBe('ok');
  });
});

describe('scan', () => {
  it('[17 §10] load and network have a value after start without a tick', async () => {
    const booted = await boot();

    expect(booted.ctx.clock.now()).toBe(0);
    expect(await outcome(booted, 'load')).toBe('ok');
    expect(await outcome(booted, 'network')).toBe('ok');
  });

  it('[17 §10] load and network are read and emitted every 5 s', async () => {
    const booted = await boot();
    const { host } = booted;

    for (const round of [1, 2]) {
      const load1 = round * 2;
      const mac = `aa:bb:cc:dd:ee:0${String(round)}`;
      host.setFile('/proc/loadavg', LOADAVG.replace('0.50', String(load1)));
      host.setFile('/sys/class/net/eth0/address', `${mac}\n`);
      const before = [emitted(booted, 'load').length, emitted(booted, 'network').length];

      await pass(booted, 4_999);
      expect([emitted(booted, 'load').length, emitted(booted, 'network').length]).toEqual(before);

      await pass(booted, 1);
      expect(emitted(booted, 'load').at(-1)).toMatchObject({ cpu: { load1 } });
      const network = SystemNetwork.codec.decode(emitted(booted, 'network').at(-1) ?? null);
      expect(network.interfaces.find((entry) => entry.name === 'eth0')?.mac).toBe(mac);
      expect(await read(booted, 'load')).toMatchObject({ cpu: { load1 } });
    }
  });
});

describe('write surface', () => {
  it.each(READINGS)('[17 §8] SET on %s is refused', async (at) => {
    const booted = await boot();

    const res = await send(booted, 'SET', at, true);

    expect(res).toMatchObject({ ok: false, error: { kind: 'unsupported-method' } });
  });

  it('[17 §8] a tail that is none of the five is unknown-address', async () => {
    const booted = await boot();

    expect(await outcome(booted, 'reboot')).toBe('unknown-address');
  });
});
