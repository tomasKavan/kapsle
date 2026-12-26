import { describe, expect, it } from 'vitest';

import { SystemNetwork } from './system-network.js';
import {
  boot,
  goodHost,
  INTERFACES,
  outcome,
  pass,
  read,
  setInterface,
  type Booted,
} from './testing/system-fixtures.js';

async function interfaces(booted: Booted): Promise<SystemNetwork['interfaces']> {
  const value = SystemNetwork.codec.decode(await read(booted, 'network'));
  return [...value.interfaces].sort((a, b) => a.name.localeCompare(b.name));
}

const named = async (booted: Booted, name: string) =>
  (await interfaces(booted)).find((entry) => entry.name === name);

const names = async (booted: Booted) => (await interfaces(booted)).map((entry) => entry.name);

describe('network', () => {
  it('[17 §5] interfaces are the entries of /sys/class/net, mac from address', async () => {
    const host = goodHost();
    // Known to Node only: it is no interface of the driver.
    host.setNetworkInterfaces({ ...INTERFACES, ghost: INTERFACES.lo });
    const booted = await boot(host);

    expect((await interfaces(booted)).map(({ name, mac }) => ({ name, mac }))).toEqual([
      { name: 'eth0', mac: 'aa:bb:cc:dd:ee:ff' },
      { name: 'lo', mac: '00:00:00:00:00:00' },
    ]);
  });

  it('[17 §5] up is true for operstate up and unknown', async () => {
    const booted = await boot();

    expect(await named(booted, 'eth0')).toMatchObject({ up: true });
    expect(await named(booted, 'lo')).toMatchObject({ up: true });
  });

  it('[17 §10] an interface that is down has up false and no addresses', async () => {
    const host = goodHost();
    setInterface(host, 'eth1', 'aa:bb:cc:dd:ee:01', 'down');

    expect(await named(await boot(host), 'eth1')).toEqual({
      name: 'eth1',
      mac: 'aa:bb:cc:dd:ee:01',
      up: false,
      addresses: [],
    });
  });

  it('[17 §5] addresses are joined by name, with family and the prefix of cidr', async () => {
    const booted = await boot();

    expect((await named(booted, 'eth0'))?.addresses).toEqual([
      { family: 'IPv4', address: '192.168.1.10', prefix: 24 },
      { family: 'IPv6', address: 'fe80::1', prefix: 64 },
    ]);
    expect((await named(booted, 'lo'))?.addresses).toEqual([
      { family: 'IPv4', address: '127.0.0.1', prefix: 8 },
    ]);
  });

  it('[17 §5] an interface unknown to os.networkInterfaces() has no addresses', async () => {
    const host = goodHost();
    setInterface(host, 'can0', '', 'up');

    expect(await named(await boot(host), 'can0')).toMatchObject({ up: true, addresses: [] });
  });

  it.each(['address', 'operstate'])(
    '[17 §5] an interface whose %s cannot be read is left out, the others stay',
    async (file) => {
      const host = goodHost();
      setInterface(host, 'usb0', 'aa:bb:cc:dd:ee:02', 'up');
      host.removeFile(`/sys/class/net/usb0/${file}`);
      const booted = await boot(host);

      expect(await names(booted)).toEqual(['eth0', 'lo']);
    },
  );

  it('[17 §2] an interface with a file over 1 MB is only left out', async () => {
    const host = goodHost();
    setInterface(host, 'usb0', 'a'.repeat(1_100_000), 'up');
    const booted = await boot(host);

    expect(await names(booted)).toEqual(['eth0', 'lo']);
  });

  it('[17 §2] an interface with a file slower than 2 s is only left out', async () => {
    const host = goodHost();
    setInterface(host, 'usb0', 'aa:bb:cc:dd:ee:02', 'up');
    host.hang('readFile', '/sys/class/net/usb0/address');
    const booted = await boot(host);

    expect(await names(booted)).toEqual(['eth0', 'lo']);
  });

  it('[17 §2] has a value again after the next good scan', async () => {
    const booted = await boot();

    booted.host.setNetworkInterfaces(undefined);
    await pass(booted, 5_000);
    expect(await outcome(booted, 'network')).toBe('unreachable');

    booted.host.setNetworkInterfaces(INTERFACES);
    await pass(booted, 5_000);

    expect(await names(booted)).toEqual(['eth0', 'lo']);
    expect(await read(booted, '$unreachable')).toEqual([]);
  });
});
