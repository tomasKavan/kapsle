import type * as Fs from 'node:fs/promises';
import { link, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { replaceFile } from './replace-file.js';

/** `sync` and `rename`, in the order they happen. */
const events = vi.hoisted((): string[] => []);

// the file system still does everything; this only notes what is flushed and when it is renamed
vi.mock('node:fs/promises', async (load) => {
  const real = await load<typeof Fs>();
  const open: typeof real.open = async (...args) => {
    const handle = await real.open(...args);
    for (const method of ['sync', 'datasync'] as const) {
      const flush = handle[method].bind(handle);
      handle[method] = () => {
        events.push('sync');
        return flush();
      };
    }
    return handle;
  };
  const write: typeof real.writeFile = async (file, data, options) => {
    await real.writeFile(file, data, options);
    if (typeof options === 'object' && options !== null && 'flush' in options && options.flush) {
      events.push('sync');
    }
  };
  const rename: typeof real.rename = async (from, to) => {
    events.push('rename');
    await real.rename(from, to);
  };
  const mocked = { ...real, open, writeFile: write, rename };
  return { ...mocked, default: mocked };
});

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kapsle-replace-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const modeOf = async (path: string): Promise<number> => (await stat(path)).mode & 0o777;

describe('replaceFile', () => {
  it('[03 §5.2] the new file is flushed, then renamed over the old one', async () => {
    const path = join(dir, 'file.yaml');
    await writeFile(path, 'old\n');
    // a second name of the old file: a write in place would show through it
    await link(path, join(dir, 'old.yaml'));
    events.length = 0;

    await replaceFile(path, 'new\n');

    expect(await readFile(path, 'utf8')).toBe('new\n');
    expect(await readFile(join(dir, 'old.yaml'), 'utf8')).toBe('old\n');
    expect(events.indexOf('sync')).toBeGreaterThanOrEqual(0);
    expect(events.indexOf('rename')).toBeGreaterThan(events.indexOf('sync'));
    expect((await readdir(dir)).sort()).toEqual(['file.yaml', 'old.yaml']);
  });

  it('[03 §5.1] the new file has the mode asked for, whatever the old one had', async () => {
    const path = join(dir, 'file.yaml');
    await writeFile(path, 'old\n', { mode: 0o644 });

    await replaceFile(path, 'new\n', 0o600);

    expect(await modeOf(path)).toBe(0o600);
  });
});
