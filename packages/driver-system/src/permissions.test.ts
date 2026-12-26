import { describe, expect, it, vi } from 'vitest';

import { boot, pass, read, reload } from './testing/system-fixtures.js';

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
});
