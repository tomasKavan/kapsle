import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { DecidePluginsJson, PluginsJsonDecision } from './change-plugins-json.js';
import {
  BUILT_IN,
  CHANGES,
  createPluginsJsonFixture,
  statuses,
  type Change,
  type PluginsJsonFixture,
} from './testing/plugins-json-fixtures.js';
import { pluginBlock } from './testing/stage-fixtures.js';

const A = '@acme/a';
const B = '@bee/b';
const SYSTEM = '@sol/system';
const GONE = '@gone/gone';

let fx: PluginsJsonFixture;

/** `current`: A 1.0.0, which requires B, and B. */
beforeEach(async () => {
  fx = await createPluginsJsonFixture();
  fx.plugin(B);
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('acme', { requires: { [B]: '>=1' } }) });
  fx.publish(A, '2.0.0', { kapsle: pluginBlock('acme') });
  await fx.generation('gen-0007', [`${A}@1.0.0`, `${B}@1.0.0`]);
  await fx.link('current', 'gen-0007');
});
afterEach(() => fx.dispose());

/** `next`: A 2.0.0, which requires nothing, and B. */
async function stage(): Promise<void> {
  await fx.generation('gen-0008', [`${A}@2.0.0`, `${B}@1.0.0`]);
  await fx.link('next', 'gen-0008');
}

/** A caller that notes what it sees. */
function watching(decision: PluginsJsonDecision = 'write') {
  const seen: unknown[] = [];
  const decide: DecidePluginsJson = ({ current, next }) => {
    seen.push({ current: statuses(current), next: statuses(next) });
    return decision;
  };
  return { seen, decide };
}

describe('[03 §2.5] what the caller sees before the write', () => {
  it('[03 §2.5] the package is `disabled` with `current` and with `next`, the file is still the old one', async () => {
    await stage();
    await fx.disabled(GONE);
    const file = join(fx.pluginsDir, 'plugins.json');
    const old = await readFile(file, 'utf8');
    const seen: unknown[] = [];

    const result = await fx.change(
      'disable',
      A,
      async ({ current, next }): Promise<PluginsJsonDecision> => {
        seen.push(statuses(current), statuses(next), await readFile(file, 'utf8'));
        return 'write';
      },
    );

    const disabled = { [A]: 'disabled', [B]: 'active' };
    expect(seen).toEqual([disabled, disabled, old]);
    expect(result).toMatchObject({ ok: true, outcome: 'written' });
    expect(await fx.list()).toEqual([A, GONE]);
  });

  it('[03 §2.5] a package the running A requires: A is lost with `current`, not with `next`', async () => {
    await stage();
    const { seen, decide } = watching();

    const result = await fx.change('disable', B, decide);

    expect(seen).toEqual([
      {
        current: { [A]: 'incompatible', [B]: 'disabled' },
        next: { [A]: 'active', [B]: 'disabled' },
      },
    ]);
    if (!result.ok) throw new Error('not written');
    expect(statuses(result.preview.current)).toEqual({ [A]: 'incompatible', [B]: 'disabled' });
    expect(statuses(result.preview.next)).toEqual({ [A]: 'active', [B]: 'disabled' });
  });

  it('[03 §2.5] enable of a package that conflicts with another: both are `conflict`', async () => {
    const twin = '@acme/twin';
    fx.plugin(twin);
    await fx.generation('gen-0008', [`${A}@2.0.0`, `${twin}@1.0.0`]);
    await fx.link('next', 'gen-0008');
    await fx.disabled(twin);
    const { seen, decide } = watching();

    await fx.change('enable', twin, decide);

    expect(seen).toMatchObject([{ next: { [A]: 'conflict', [twin]: 'conflict' } }]);
  });

  it('[03 §2.5] with nothing staged there is no `next`', async () => {
    const previews: unknown[] = [];

    await fx.change('disable', B, (preview) => {
      previews.push(preview);
      return 'write';
    });

    expect(previews).toHaveLength(1);
    expect(previews[0]).toHaveProperty('current');
    expect(previews[0]).not.toHaveProperty('next');
  });

  it('[03 §2.5] without a `current` the system packages are still there', async () => {
    const fresh = await createPluginsJsonFixture();
    try {
      fresh.plugin(B);
      await fresh.system(SYSTEM);
      await fresh.generation('gen-0001', [`${B}@1.0.0`]);
      await fresh.link('next', 'gen-0001');
      const { seen, decide } = watching();

      await fresh.change('disable', SYSTEM, decide);

      expect(seen).toEqual([
        { current: { [SYSTEM]: 'disabled' }, next: { [SYSTEM]: 'disabled', [B]: 'active' } },
      ]);
    } finally {
      await fresh.dispose();
    }
  });
});

describe('[03 §2.5] the caller decides', () => {
  it.each(CHANGES)('[03 §2.5] %s: a refusal writes nothing', async (change) => {
    await fx.disabled(B);
    const before = await fx.snapshot();
    const { seen, decide } = watching('discard');

    const result = await fx.change(change, change === 'enable' ? B : A, decide);

    expect(result).toMatchObject({ ok: true, outcome: 'discarded' });
    expect(seen).toHaveLength(1);
    expect(await fx.snapshot()).toEqual(before);
  });

  it('[03 §2.5] a refusal creates no file', async () => {
    const before = await fx.snapshot();

    expect(await fx.change('disable', A, () => 'discard')).toMatchObject({ outcome: 'discarded' });

    expect(await fx.snapshot()).toEqual(before);
  });

  it('[03 §2.5] a caller that throws: the error comes through, nothing is written', async () => {
    await fx.disabled(B);
    const before = await fx.snapshot();

    const failing = fx.change('disable', A, () => {
      throw new Error('boom');
    });

    await expect(failing).rejects.toThrow('boom');
    expect(await fx.snapshot()).toEqual(before);
    expect(fx.isLockFree()).toBe(true);
  });
});

describe('[04 §9.3] the lock of a change', () => {
  it.each<PluginsJsonDecision>(['write', 'discard'])(
    '[04 §9.3] is held while the caller decides and free after a `%s`',
    async (decision) => {
      const free: boolean[] = [];

      const result = await fx.change('disable', A, () => {
        free.push(fx.isLockFree());
        return decision;
      });

      expect(result).toMatchObject({ ok: true });
      expect(free).toEqual([false]);
      expect(fx.isLockFree()).toBe(true);
    },
  );

  it.each([
    ['unknown-package', GONE],
    ['builtin', BUILT_IN],
  ])('[04 §9.3] is free after `%s`, and the caller is not asked', async (kind, name) => {
    const { seen, decide } = watching();

    expect(await fx.change('disable', name, decide)).toMatchObject({ ok: false, kind });

    expect(seen).toEqual([]);
    expect(fx.isLockFree()).toBe(true);
  });

  it.each<[Change, string, string]>([
    ['enable', 'healthy', JSON.stringify({ disabled: [A] })],
    ['disable', 'healthy', JSON.stringify({ disabled: [B] })],
    ['enable', 'broken', '{ "disabled": ['],
    ['disable', 'broken', '{ "disabled": ['],
  ])(
    '[04 §9.5] %s while someone else holds the lock is `busy`, a %s file is as it was',
    async (change, _state, text) => {
      await fx.writePluginsJson(text);
      await fx.holdLock();
      const before = await fx.snapshot();
      const { seen, decide } = watching();

      expect(await fx.change(change, A, decide)).toEqual({ ok: false, kind: 'busy' });

      expect(seen).toEqual([]);
      expect(await fx.snapshot()).toEqual(before);
    },
  );
});
