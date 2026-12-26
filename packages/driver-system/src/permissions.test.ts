import { describe, expect, it, vi } from 'vitest';

import { file, LOG_PATH, source, sources } from './testing/log-fixtures.js';
import {
  boot,
  call,
  failure,
  goodHost,
  pass,
  read,
  reload,
  setProcess,
} from './testing/system-fixtures.js';

const childProcess = vi.hoisted(() => ({
  exec: vi.fn(),
  execFile: vi.fn(),
  execFileSync: vi.fn(),
  execSync: vi.fn(),
  fork: vi.fn(),
  spawn: vi.fn(),
  spawnSync: vi.fn(),
}));

vi.mock('node:child_process', () => ({ ...childProcess, default: childProcess }));

describe('permissions', () => {
  it('[17 §10] no child process is ever started', async () => {
    const booted = await boot();

    await pass(booted, 10_000);
    await reload(booted, { log: { sources: [] } });
    for (const at of ['info', 'load', 'network']) await read(booted, at);
    await booted.instance.drain();
    await booted.instance.stop();

    for (const [name, double] of Object.entries(childProcess)) {
      expect(double, name).not.toHaveBeenCalled();
    }
  });

  it('[17 §10] no child process is started by processes, log and $refs', async () => {
    const host = goodHost();
    setProcess(host, 1);
    host.setFile(LOG_PATH, file(['a line']));
    const booted = await boot(host, sources(source('app', LOG_PATH)));

    expect(failure(await call(booted, 'processes'))).toBe('ok');
    expect(failure(await call(booted, 'log', { source: 'app' }))).toBe('ok');
    expect(failure(await call(booted, '$refs', { type: 'system.logSource' }))).toBe('ok');

    for (const [name, double] of Object.entries(childProcess)) {
      expect(double, name).not.toHaveBeenCalled();
    }
  });
});
