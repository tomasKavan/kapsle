import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  BUILT_IN,
  CHANGES,
  createPluginsJsonFixture,
  type PluginsJsonFixture,
} from './testing/plugins-json-fixtures.js';

/** In `current` and in `next`. */
const A = '@acme/a';
/** Only in `current`. */
const RUNNING = '@bee/running';
/** Only in `next`. */
const STAGED = '@cat/staged';
/** Only in `previous`. */
const OLD = '@dog/old';
/** In the system root. */
const SYSTEM = '@sol/system';
/** In no root. */
const GONE = '@gone/gone';

let fx: PluginsJsonFixture;

beforeEach(async () => {
  fx = await createPluginsJsonFixture();
  fx.plugin(A, RUNNING, STAGED, OLD);
  await fx.system(SYSTEM);
  await fx.generation('gen-0006', [`${OLD}@1.0.0`]);
  await fx.generation('gen-0007', [`${A}@1.0.0`, `${RUNNING}@1.0.0`]);
  await fx.generation('gen-0008', [`${A}@1.0.0`, `${STAGED}@1.0.0`]);
  await fx.link('previous', 'gen-0006');
  await fx.link('current', 'gen-0007');
  await fx.link('next', 'gen-0008');
});
afterEach(() => fx.dispose());

const WRITTEN = { ok: true, outcome: 'written' };

describe('[04 §9.2] changing a healthy plugins.json', () => {
  it.each([
    ['user', A],
    ['system', SYSTEM],
  ])('[04 §9.2] disable adds the name of a %s package', async (_source, name) => {
    await fx.disabled();

    expect(await fx.change('disable', name)).toMatchObject(WRITTEN);

    expect(await fx.list()).toEqual([name]);
  });

  it.each([
    ['user', A],
    ['system', SYSTEM],
  ])('[04 §9.2] enable takes the name of a %s package out', async (_source, name) => {
    await fx.disabled(name);

    expect(await fx.change('enable', name)).toMatchObject(WRITTEN);

    expect(await fx.list()).toEqual([]);
  });

  it('[04 §9.2] the other names stay, also those in no root', async () => {
    await fx.disabled(GONE, RUNNING);

    expect(await fx.change('disable', A)).toMatchObject(WRITTEN);
    expect(await fx.list()).toEqual([A, RUNNING, GONE]);

    expect(await fx.change('enable', A)).toMatchObject(WRITTEN);
    expect(await fx.list()).toEqual([RUNNING, GONE]);
  });

  it('[04 §9.2] a missing file is created', async () => {
    expect(await fx.change('disable', A)).toMatchObject(WRITTEN);

    expect(await fx.list()).toEqual([A]);
  });

  it('[04 §9.2] a missing file is created in a state dir without `plugins/`', async () => {
    const fresh = await createPluginsJsonFixture();
    try {
      await fresh.system(SYSTEM);

      expect(await fresh.change('disable', SYSTEM)).toMatchObject(WRITTEN);

      expect(await fresh.list()).toEqual([SYSTEM]);
    } finally {
      await fresh.dispose();
    }
  });

  it('[04 §9.2] disable of a disabled package is ok and adds no second name', async () => {
    await fx.disabled(A, RUNNING);

    expect(await fx.change('disable', A)).toMatchObject({ ok: true });

    expect(await fx.list()).toEqual([A, RUNNING]);
  });

  it('[04 §9.2] enable of an enabled package is ok and the list says the same', async () => {
    await fx.disabled(RUNNING);

    expect(await fx.change('enable', A)).toMatchObject({ ok: true });

    expect(await fx.list()).toEqual([RUNNING]);
  });

  it.each(CHANGES)(
    '[04 §9.2] %s: `current`, `next`, `previous` and their generations stay as they were',
    async (change) => {
      await fx.disabled(RUNNING);
      const kept = ['current', 'next', 'previous', 'gen-0006', 'gen-0007', 'gen-0008'];
      const look = () => Promise.all(kept.map((entry) => fx.snapshot(entry)));
      const before = await look();

      expect(await fx.change(change, RUNNING)).toMatchObject(WRITTEN);

      expect(await look()).toEqual(before);
      expect(await fx.entries()).toEqual([...kept, 'plugins.json'].sort());
    },
  );
});

describe('[03 §2.5] which names can be changed', () => {
  it.each([
    ['next', STAGED],
    ['current', RUNNING],
  ])('[03 §2.5] a package only in `%s` can be disabled', async (_pointer, name) => {
    await fx.disabled();

    expect(await fx.change('disable', name)).toMatchObject(WRITTEN);

    expect(await fx.list()).toEqual([name]);
  });

  it('[03 §2.5] enable of a name in no root that the file holds takes it out', async () => {
    await fx.disabled(GONE, A);

    expect(await fx.change('enable', GONE)).toMatchObject(WRITTEN);

    expect(await fx.list()).toEqual([A]);
  });

  it('[03 §2.5] enable of a name in no root that the file does not hold is `unknown-package`', async () => {
    await fx.disabled(A);
    const before = await fx.snapshot();

    expect(await fx.change('enable', GONE)).toMatchObject({ ok: false, kind: 'unknown-package' });

    expect(await fx.snapshot()).toEqual(before);
    expect(fx.isLockFree()).toBe(true);
  });

  it.each([
    ['in no root', GONE, [A]],
    ['in no root that the file holds', GONE, [A, GONE]],
    ['only in `previous`, which is no root,', OLD, [A]],
  ])('[03 §2.5] disable of a name %s is `unknown-package`', async (_what, name, disabled) => {
    await fx.disabled(...disabled);
    const before = await fx.snapshot();

    expect(await fx.change('disable', name)).toMatchObject({ ok: false, kind: 'unknown-package' });

    expect(await fx.snapshot()).toEqual(before);
    expect(fx.isLockFree()).toBe(true);
  });

  it.each(CHANGES)('[04 §9.2] %s of a built-in is `builtin`', async (change) => {
    await fx.disabled(A);
    const before = await fx.snapshot();

    expect(await fx.change(change, BUILT_IN)).toMatchObject({ ok: false, kind: 'builtin' });

    expect(await fx.snapshot()).toEqual(before);
    expect(fx.isLockFree()).toBe(true);
  });

  it.each(CHANGES)(
    '[03 §2.5] %s of a built-in with a user copy is `builtin`, also when the file holds the name',
    async (change) => {
      const copied = await createPluginsJsonFixture();
      try {
        copied.plugin(BUILT_IN);
        await copied.generation('gen-0001', [`${BUILT_IN}@1.0.0`]);
        await copied.link('current', 'gen-0001');
        await copied.disabled(BUILT_IN);
        const before = await copied.snapshot();

        expect(await copied.change(change, BUILT_IN)).toMatchObject({ ok: false, kind: 'builtin' });

        expect(await copied.snapshot()).toEqual(before);
        expect(copied.isLockFree()).toBe(true);
      } finally {
        await copied.dispose();
      }
    },
  );
});
