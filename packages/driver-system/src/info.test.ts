import { describe, expect, it } from 'vitest';

import type { SystemConfig } from './system-config.js';
import { SystemInfo } from './system-info.js';
import {
  boot,
  dpkgEntry,
  goodHost,
  manifest,
  member,
  outcome,
  pass,
  read,
  reload,
  type Booted,
} from './testing/system-fixtures.js';

const version = member(manifest(), 'version');

const CHANGED: SystemConfig = {
  log: { sources: [{ id: 'a', kind: 'file', path: '/var/log/a.log', parse: 'none' }] },
};

const info = async (booted: Booted) => SystemInfo.codec.decode(await read(booted, 'info'));

const names = (value: SystemInfo) => value.packages.map((entry) => entry.name).sort();

/** A dpkg status db of at least `bytes` bytes with one `unipi-*` entry at its end. */
function longStatus(bytes: number): string {
  const filler = dpkgEntry('filler', '1.0');
  return filler.repeat(Math.ceil(bytes / filler.length)) + dpkgEntry('unipi-last', '9.9');
}

describe('info', () => {
  it('[17 §3] has hostname, machineId, kapsleVersion, osVersion and bootTime', async () => {
    const booted = await boot();

    expect(await read(booted, 'info')).toMatchObject({
      hostname: 'plc-1',
      machineId: '0123456789abcdef0123456789abcdef',
      kapsleVersion: version,
      osVersion: 'Debian GNU/Linux 12 (bookworm)',
      // A timestamp is epoch seconds on the wire (06 §2).
      bootTime: 1_750_000_000,
    });
  });

  it('[17 §3] packages lists only unipi-* entries, with name and version', async () => {
    const host = goodHost();
    host.setFile(
      '/var/lib/dpkg/status',
      dpkgEntry('bash', '5.2') +
        dpkgEntry('unipi-kernel', '1.80') +
        dpkgEntry('libunipi', '2.0') +
        dpkgEntry('unipi-tools', '3.1-2+deb12'),
    );
    const { packages } = await info(await boot(host));

    expect([...packages].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'unipi-kernel', version: '1.80' },
      { name: 'unipi-tools', version: '3.1-2+deb12' },
    ]);
  });

  it('[17 §3] not-installed, config-files and half-installed are left out', async () => {
    const host = goodHost();
    host.setFile(
      '/var/lib/dpkg/status',
      dpkgEntry('unipi-a', '1', 'install ok installed') +
        dpkgEntry('unipi-b', '1', 'install ok half-configured') +
        dpkgEntry('unipi-c', '1', 'install ok unpacked') +
        dpkgEntry('unipi-d', '1', 'purge ok not-installed') +
        dpkgEntry('unipi-e', '1', 'deinstall ok config-files') +
        dpkgEntry('unipi-f', '1', 'install reinstreq half-installed') +
        dpkgEntry('unipi-g', '1', 'hold ok installed'),
    );

    expect(names(await info(await boot(host)))).toEqual([
      'unipi-a',
      'unipi-b',
      'unipi-c',
      'unipi-g',
    ]);
  });

  it('[17 §10] a dpkg status db over 1 MB is read', async () => {
    const host = goodHost();
    host.setFile('/var/lib/dpkg/status', longStatus(1_100_000));

    expect(names(await info(await boot(host)))).toEqual(['unipi-last']);
  });

  it('[17 §10] a dpkg status db over 16 MB is not read: info is unreachable', async () => {
    const host = goodHost();
    host.setFile('/var/lib/dpkg/status', longStatus(17_000_000));
    const booted = await boot(host);

    expect(await outcome(booted, 'info')).toBe('unreachable');
  });

  it('[17 §3] is not read again during the run', async () => {
    const booted = await boot();
    const first = await info(booted);
    const reads = () =>
      booted.host.calls.filter(
        (call) =>
          call.op === 'readFile' && ['/etc/os-release', '/var/lib/dpkg/status'].includes(call.path),
      ).length;
    const before = reads();

    booted.host.setFile('/etc/os-release', 'PRETTY_NAME="Other"\n');
    await pass(booted, 60_000);

    expect(await info(booted)).toEqual(first);
    expect(reads()).toBe(before);
  });

  it('[17 §3] a reload with a changed config computes info again', async () => {
    const booted = await boot();
    booted.host.setFile('/etc/os-release', 'PRETTY_NAME="Other"\n');

    await reload(booted, CHANGED);

    expect((await info(booted)).osVersion).toBe('Other');
  });

  it('[17 §3] a reload with an equal config does not compute info again', async () => {
    const booted = await boot(goodHost(), CHANGED);
    booted.host.setFile('/etc/os-release', 'PRETTY_NAME="Other"\n');

    await reload(booted, structuredClone(CHANGED));

    expect((await info(booted)).osVersion).toBe('Debian GNU/Linux 12 (bookworm)');
  });

  it('[17 §3] info that failed has its value after a reload with a changed config', async () => {
    const host = goodHost();
    host.removeFile('/etc/os-release');
    const booted = await boot(host);
    expect(await outcome(booted, 'info')).toBe('unreachable');

    host.setFile('/etc/os-release', 'PRETTY_NAME="Other"\n');
    await reload(booted, CHANGED);

    expect((await info(booted)).osVersion).toBe('Other');
    expect(await read(booted, '$unreachable')).toEqual([]);
  });

  it('[17 §3.1] has no hardware field without a link', async () => {
    const booted = await boot();

    expect(await read(booted, 'info')).not.toHaveProperty('hardware');
  });
});
