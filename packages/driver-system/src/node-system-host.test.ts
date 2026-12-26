import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { nodeSystemHost } from './node-system-host.js';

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

/** Longer than one chunk of a file stream (64 kB), so the answer is joined from several. */
const CONTENT = Uint8Array.from({ length: 200_000 }, (_, i) => i % 251);

let dir: string;
let file: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kapsle-system-host-'));
  file = join(dir, 'source');
  await writeFile(file, CONTENT);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('nodeSystemHost', () => {
  it('[17 §10] no method of the real host starts a child process', async () => {
    // a new method of the host has to be called here too
    expect(Object.keys(nodeSystemHost).sort()).toEqual([
      'networkInterfaces',
      'readDir',
      'readFile',
      'statfs',
    ]);

    expect(await nodeSystemHost.readFile(file, CONTENT.length)).toMatchObject({ ok: true });
    expect(await nodeSystemHost.readDir(dir)).toEqual({ ok: true, value: ['source'] });
    expect(await nodeSystemHost.statfs(dir)).toMatchObject({ ok: true });
    expect(nodeSystemHost.networkInterfaces()).toMatchObject({ ok: true });

    for (const [name, double] of Object.entries(childProcess)) {
      expect(double, name).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['at most maxBytes of a longer file', 100_000, 100_000],
    ['the whole of a shorter file', CONTENT.length + 1, CONTENT.length],
  ])('[17 §1] readFile returns %s', async (_name, maxBytes, length) => {
    const result = await nodeSystemHost.readFile(file, maxBytes);
    if (!result.ok) throw new Error(result.detail);
    expect(Buffer.from(result.value).equals(CONTENT.subarray(0, length))).toBe(true);
  });

  it.each([
    ['readFile', (path: string) => nodeSystemHost.readFile(path, 100)],
    ['readDir', (path: string) => nodeSystemHost.readDir(path)],
    ['statfs', (path: string) => nodeSystemHost.statfs(path)],
  ])('[17 §2] %s of a missing path answers unreadable', async (_name, call) => {
    await expect(call(join(dir, 'missing'))).resolves.toMatchObject({
      ok: false,
      kind: 'unreadable',
    });
  });
});
