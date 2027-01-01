import type * as Fs from 'node:fs/promises';
import { link, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createPluginsJsonFixture,
  type PluginsJsonFixture,
} from './testing/plugins-json-fixtures.js';

type Step = 'sync' | 'rename';

/** The steps of writing `plugins.json` in their order, and the one that fails. */
const disk = vi.hoisted((): { steps: Step[]; failing: Step | undefined } => ({
  steps: [],
  failing: undefined,
}));

// the file system still does everything; this notes the flush and the rename, and can stop one
vi.mock('node:fs/promises', async (load) => {
  const real = await load<typeof Fs>();
  const step = (what: Step): void => {
    disk.steps.push(what);
    if (disk.failing === what) throw new Error(`no ${what}: disk full`);
  };
  const open: typeof real.open = async (...args) => {
    const handle = await real.open(...args);
    // other files, and a flush of the directory, do not count
    if (!basename(String(args[0])).includes('plugins.json')) return handle;
    for (const method of ['sync', 'datasync'] as const) {
      const flush = handle[method].bind(handle);
      handle[method] = async () => {
        step('sync');
        await flush();
      };
    }
    return handle;
  };
  const rename: typeof real.rename = async (from, to) => {
    if (basename(String(to)) === 'plugins.json') step('rename');
    await real.rename(from, to);
  };
  const mocked = { ...real, open, rename };
  return { ...mocked, default: mocked };
});

const A = '@acme/a';
const B = '@bee/b';
const HEALTHY = JSON.stringify({ disabled: [B] });
const BROKEN = '{ "disabled": ["@bee/b"';

let fx: PluginsJsonFixture;
let file: string;

beforeEach(async () => {
  fx = await createPluginsJsonFixture();
  file = join(fx.pluginsDir, 'plugins.json');
  fx.plugin(A, B);
  await fx.generation('gen-0001', [`${A}@1.0.0`, `${B}@1.0.0`]);
  await fx.link('current', 'gen-0001');
  disk.steps = [];
  disk.failing = undefined;
});
afterEach(() => fx.dispose());

describe('[04 §9.2] writing plugins.json', () => {
  it.each<[Step, string, string]>([
    ['sync', 'healthy', HEALTHY],
    ['sync', 'broken', BROKEN],
    ['rename', 'healthy', HEALTHY],
    ['rename', 'broken', BROKEN],
  ])(
    '[04 §11] a write that stops at the %s leaves the old %s file, and the lock is free',
    async (failing, _state, text) => {
      await fx.writePluginsJson(text);
      const before = await fx.snapshot('plugins.json');
      disk.failing = failing;

      await expect(fx.change('disable', A)).rejects.toThrow('disk full');

      expect(await fx.snapshot('plugins.json')).toEqual(before);
      expect(fx.isLockFree()).toBe(true);
    },
  );

  it('[04 §9.2] the new file is flushed, then renamed over the old one', async () => {
    await fx.writePluginsJson(HEALTHY);
    // a second name of the old file: a write in place would show through it
    const old = join(fx.target.stateDir, 'old.json');
    await link(file, old);

    expect(await fx.change('disable', A)).toMatchObject({ ok: true, outcome: 'written' });

    expect(disk.steps).toEqual(['sync', 'rename']);
    expect(await fx.list()).toEqual([A, B]);
    expect(await readFile(old, 'utf8')).toBe(HEALTHY);
  });

  it('[04 §9.2] a tmp file a crash left behind does not stop the next write', async () => {
    await fx.writePluginsJson(HEALTHY);
    await writeFile(`${file}.tmp`, '{ "dis');

    expect(await fx.change('disable', A)).toMatchObject({ ok: true, outcome: 'written' });

    expect(await fx.list()).toEqual([A, B]);
  });
});
