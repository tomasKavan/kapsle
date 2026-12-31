import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { StageDecision } from './built-generation.js';
import { discardNext } from './discard-next.js';
import { stageRollback, type StageRollbackInput } from './stage-rollback.js';
import { createStageFixture, pluginBlock, type StageFixture } from './testing/stage-fixtures.js';

const A = '@acme/a';
const B = '@bee/b';

let fx: StageFixture;

beforeEach(async () => {
  fx = await createStageFixture();
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('acme') });
  fx.publish(A, '2.0.0', { kapsle: pluginBlock('acme') });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('bee') });
  await fx.generation('gen-0007', [`${A}@2.0.0`, `${B}@1.0.0`]);
  await fx.link('current', 'gen-0007');
});
afterEach(() => fx.dispose());

/** `previous` → gen-0006 with A 1.0.0. */
async function addPrevious(): Promise<void> {
  await fx.generation('gen-0006', [`${A}@1.0.0`]);
  await fx.link('previous', 'gen-0006');
}
/** `next` → gen-0008 with B. */
async function stage(): Promise<void> {
  await fx.generation('gen-0008', [`${B}@1.0.0`]);
  await fx.link('next', 'gen-0008');
}

const rollback = (decide?: StageRollbackInput['decide']) =>
  stageRollback({ ...fx.target, ...(decide === undefined ? {} : { decide }) });
const discard = () => discardNext(fx.target.stateDir);

const ROLLED_BACK = { current: 'gen-0007', next: 'gen-0006', previous: 'gen-0006' };

describe('[04 §9.2] rollback', () => {
  it('[04 §11] stages the generation of `previous`; `current` and `previous` stay', async () => {
    await addPrevious();
    const before = await fx.snapshot();

    const result = await rollback();

    expect(result).toMatchObject({ ok: true, outcome: 'staged' });
    if (!result.ok) throw new Error('not staged');
    const user = result.built.assembly.packages.filter(({ source }) => source === 'user');
    expect(user).toMatchObject([{ name: A, version: '1.0.0', status: 'active' }]);
    expect(await fx.pointers()).toEqual(ROLLED_BACK);
    expect(await fx.snapshot()).toEqual(expect.arrayContaining([...before]));
    expect(await fx.entries()).toEqual(['current', 'gen-0006', 'gen-0007', 'next', 'previous']);
  });

  it('[04 §11] without a `previous` it fails and changes nothing', async () => {
    await stage();
    const before = await fx.snapshot();

    expect(await rollback()).toEqual({ ok: false, kind: 'no-previous' });

    expect(await fx.snapshot()).toEqual(before);
    expect(fx.isLockFree()).toBe(true);
  });

  it('[04 §11] in a state dir without `plugins/` it fails the same way', async () => {
    const empty = await createStageFixture();
    try {
      expect(await stageRollback(empty.target)).toEqual({ ok: false, kind: 'no-previous' });
      expect(await empty.entries()).toEqual([]);
    } finally {
      await empty.dispose();
    }
  });

  it('[04 §9.2] replaces a staged `next`', async () => {
    await addPrevious();
    await stage();

    expect(await rollback()).toMatchObject({ ok: true, outcome: 'staged' });

    expect(await fx.pointers()).toEqual(ROLLED_BACK);
  });

  it('[03 §2.5] a package of `previous` that would not be active does not refuse it', async () => {
    await addPrevious();
    await fx.writePluginsJson(JSON.stringify({ disabled: [A] }));

    const result = await rollback();

    expect(result).toMatchObject({ ok: true, outcome: 'staged' });
    if (!result.ok) throw new Error('not staged');
    expect(result.built.assembly.packages).toContainEqual(
      expect.objectContaining({ name: A, status: 'disabled' }),
    );
    expect(await fx.pointers()).toEqual(ROLLED_BACK);
  });

  it('[03 §2.5] the caller decides under the lock, before `next` moves', async () => {
    await addPrevious();
    await stage();
    const seen: unknown[] = [];

    await rollback(async (): Promise<StageDecision> => {
      seen.push(fx.isLockFree(), (await fx.pointers()).next);
      return 'stage';
    });

    expect(seen).toEqual([false, 'gen-0008']);
    expect(await fx.pointers()).toEqual(ROLLED_BACK);
    expect(fx.isLockFree()).toBe(true);
  });

  it('[03 §2.5] the caller decides against it: nothing changed, `previous` is not deleted', async () => {
    await addPrevious();
    await stage();
    const before = await fx.snapshot();

    expect(await rollback(() => 'discard')).toMatchObject({ ok: true, outcome: 'discarded' });

    expect(await fx.snapshot()).toEqual(before);
    expect(fx.isLockFree()).toBe(true);
  });

  it('[03 §2.5] a caller that fails while it decides: nothing changed, the lock is free', async () => {
    await addPrevious();
    await stage();
    const before = await fx.snapshot();

    const failing = rollback(() => {
      throw new Error('boom');
    });

    await expect(failing).rejects.toThrow('boom');
    expect(await fx.snapshot()).toEqual(before);
    expect(fx.isLockFree()).toBe(true);
  });
});

describe('[03 §2.5] discard', () => {
  it('[03 §2.5] removes `next`; `current` and `previous` stay', async () => {
    await addPrevious();
    await stage();
    const kept = ['current', 'gen-0007', 'previous', 'gen-0006'];
    const look = () => Promise.all(kept.map((entry) => fx.snapshot(entry)));
    const before = await look();

    expect(await discard()).toEqual({ ok: true });

    expect(await fx.pointers()).toEqual({
      current: 'gen-0007',
      next: undefined,
      previous: 'gen-0006',
    });
    expect(await look()).toEqual(before);
    expect(fx.isLockFree()).toBe(true);
  });

  it('[03 §2.5] after a rollback it removes only `next`, not the generation of `previous`', async () => {
    await addPrevious();
    const before = await fx.snapshot();
    await fx.link('next', 'gen-0006');

    expect(await discard()).toEqual({ ok: true });

    expect(await fx.snapshot()).toEqual(before);
  });
});

describe('[04 §9.5] one staging at a time', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['a rollback', () => rollback()],
    ['a discard', () => discard()],
  ])(
    '[04 §9.5] %s while someone else holds the lock is `busy` and changes nothing',
    async (_what, change) => {
      await addPrevious();
      await stage();
      await fx.holdLock();
      const before = await fx.snapshot();

      expect(await change()).toEqual({ ok: false, kind: 'busy' });

      expect(await fx.snapshot()).toEqual(before);
    },
  );
});
