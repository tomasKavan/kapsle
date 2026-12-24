// Only the file operations: `connect` and `listen` need a socket, which is Tier 2.
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { linkUnixNet } from './link-unix-net.js';

let dir = '';
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kapsle-net-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('the files of the links', () => {
  it('[05 §11] the links directory is created, open to its owner only', async () => {
    const links = join(dir, 'run', 'links');

    await linkUnixNet.makeDir(links);
    // Every driver does this: a directory that is there is fine.
    await linkUnixNet.makeDir(links);

    const stats = await stat(links);
    expect(stats.isDirectory()).toBe(true);
    expect(stats.mode & 0o077).toBe(0);
  });

  it('[05 §11] a stale socket path is removed; a missing one is no error', async () => {
    const path = join(dir, 'ext1.sock');
    await writeFile(path, '');

    await linkUnixNet.remove(path);

    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(linkUnixNet.remove(path)).resolves.toBeUndefined();
  });
});
