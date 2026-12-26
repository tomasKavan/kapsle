import { createKit, Values } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { processesDevice } from './system-devices.js';
import { Process } from './system-process.js';
import {
  body,
  boot,
  call,
  failure,
  goodHost,
  pass,
  read,
  removeProcess,
  request,
  setProcess,
  settle,
  type Booted,
} from './testing/system-fixtures.js';

const processes = Values.array(Process);

/** The result of one `processes` call, by pid; `change` happens between its two reads. */
async function snapshot(booted: Booted, change: () => void = () => undefined) {
  const pending = request(booted, 'processes');
  await settle();
  await pass(booted, 100);
  change();
  await pass(booted, 400);
  const list = processes.codec.decode(body(await pending));
  return [...list].sort((a, b) => a.pid - b.pid);
}

describe('processes', () => {
  it('[17 §6] effect none, no args, result pid, name, cpuPct, rssKb', async () => {
    const method = (await processesDevice(createKit('device'))).fields['@'];
    expect(method).toMatchObject({ shape: 'method', effect: 'none' });
    expect(method.argsSchema).toBeUndefined();

    const host = goodHost();
    setProcess(host, 1, { name: 'systemd', rssKb: 1234 });
    const booted = await boot(host);

    expect(body(await call(booted, 'processes'))).toEqual([
      { pid: 1, name: 'systemd', cpuPct: 0, rssKb: 1234 },
    ]);
  });

  it('[17 §6] one entry per numeric entry of /proc; other entries are skipped', async () => {
    const host = goodHost();
    setProcess(host, 1);
    setProcess(host, 4321, { name: 'my (odd) name' });
    host.addDir('/proc/self');
    host.addDir('/proc/12ab');

    const list = await snapshot(await boot(host));

    expect(list.map(({ pid, name }) => ({ pid, name }))).toEqual([
      { pid: 1, name: 'init' },
      { pid: 4321, name: 'my (odd) name' },
    ]);
  });

  it('[17 §6] two reads 500 ms apart: ticks 1000 → 1050 of utime + stime is cpuPct 100', async () => {
    const host = goodHost();
    setProcess(host, 1, { utime: 600, stime: 400, cutime: 10 });
    const booted = await boot(host);
    const state = { done: false };

    const pending = request(booted, 'processes').then((res) => {
      state.done = true;
      return res;
    });
    await settle();
    await pass(booted, 499);
    await settle();
    expect(state.done).toBe(false);
    setProcess(host, 1, { utime: 620, stime: 430, cutime: 900 });
    await pass(booted, 1);

    expect(processes.codec.decode(body(await pending))[0]?.cpuPct).toBeCloseTo(100, 3);
  });

  it('[17 §6] cpuPct is divided by the time that really passed', async () => {
    const host = goodHost();
    setProcess(host, 1, { utime: 1000 });
    const booted = await boot(host);

    const pending = request(booted, 'processes');
    await settle();
    // The second listing takes 500 ms more.
    const release = host.hang('readDir', '/proc');
    await pass(booted, 500);
    await settle();
    await pass(booted, 500);
    setProcess(host, 1, { utime: 1100 });
    release();

    expect(processes.codec.decode(body(await pending))[0]?.cpuPct).toBeCloseTo(100, 3);
  });

  it('[17 §10] a process with several threads can pass cpuPct 100', async () => {
    const host = goodHost();
    setProcess(host, 1, { utime: 1000 });
    const booted = await boot(host);

    const list = await snapshot(booted, () => {
      setProcess(host, 1, { utime: 1150 });
    });

    expect(list[0]?.cpuPct).toBeCloseTo(300, 3);
  });

  it('[17 §10] a new process has cpuPct 0, one gone by the second read is not listed', async () => {
    const host = goodHost();
    setProcess(host, 1);
    setProcess(host, 2);
    const booted = await boot(host);

    const list = await snapshot(booted, () => {
      removeProcess(host, 2);
      setProcess(host, 3, { utime: 40 });
    });

    expect(list.map(({ pid, cpuPct }) => [pid, cpuPct])).toEqual([
      [1, 0],
      [3, 0],
    ]);
  });

  it('[17 §10] a pid that now belongs to another process has cpuPct 0', async () => {
    const host = goodHost();
    setProcess(host, 7, { name: 'old', utime: 10, starttime: 100 });
    const booted = await boot(host);

    const list = await snapshot(booted, () => {
      setProcess(host, 7, { name: 'new', utime: 60, starttime: 200 });
    });

    expect(list).toMatchObject([{ pid: 7, name: 'new', cpuPct: 0 }]);
  });

  it('[17 §6] rssKb is VmRSS, and 0 without it', async () => {
    const host = goodHost();
    setProcess(host, 1, { rssKb: 2048 });
    setProcess(host, 2, { name: 'kthreadd' });

    const list = await snapshot(await boot(host));

    expect(list.map(({ rssKb }) => rssKb)).toEqual([2048, 0]);
  });

  it('[17 §10] a process that disappears while it is read is left out, the others stay', async () => {
    const host = goodHost();
    setProcess(host, 1);
    host.addDir('/proc/2');
    setProcess(host, 3);
    host.removeFile('/proc/3/status');
    setProcess(host, 4);
    host.removeFile('/proc/4/stat');

    const list = await snapshot(await boot(host));

    expect(list.map(({ pid }) => pid)).toEqual([1]);
  });

  it('[17 §2] a process with a file over 1 MB is only left out', async () => {
    const host = goodHost();
    setProcess(host, 1);
    setProcess(host, 2);
    host.setFile('/proc/2/status', `Name:\tbig\n${'Filler:\t1\n'.repeat(120_000)}`);

    const list = await snapshot(await boot(host));

    expect(list.map(({ pid }) => pid)).toEqual([1]);
  });

  it('[17 §10] /proc cannot be listed: unreachable, and $unreachable stays as it was', async () => {
    const host = goodHost();
    const booted = await boot(host);
    for (const name of ['sys/kernel/hostname', 'stat', 'loadavg', 'meminfo', 'mounts']) {
      host.removeFile(`/proc/${name}`);
    }

    expect(failure(await call(booted, 'processes'))).toBe('unreachable');
    expect(await read(booted, '$unreachable')).toEqual([]);
  });

  it('[17 §10] processes not done after 2 s answers timeout', async () => {
    const host = goodHost();
    setProcess(host, 1);
    const booted = await boot(host);
    host.hang('readDir', '/proc');

    expect(failure(await call(booted, 'processes'))).toBe('timeout');
    expect(booted.ctx.clock.now()).toBeLessThanOrEqual(2_100);
    expect(await read(booted, '$unreachable')).toEqual([]);
  });

  it('[17 §10] the 2 s hold for the whole call', async () => {
    const host = goodHost();
    setProcess(host, 1);
    const booted = await boot(host);
    const release = host.hang('readDir', '/proc');

    const pending = request(booted, 'processes');
    await settle();
    await pass(booted, 1_600);
    release();
    await settle();
    // 1.6 s and the 500 ms between the two reads are over 2 s.
    await pass(booted, 500);

    expect(failure(await pending)).toBe('timeout');
  });
});
