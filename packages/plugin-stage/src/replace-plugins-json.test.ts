import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readPluginsJson } from './read-plugins-json.js';
import {
  BUILT_IN,
  CHANGES,
  createPluginsJsonFixture,
  statuses,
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

const BROKEN = '{ "disabled": ["@bee/running"';
const WRITTEN = { ok: true, outcome: 'written' };

let fx: PluginsJsonFixture;

beforeEach(async () => {
  fx = await createPluginsJsonFixture();
  fx.plugin(A, RUNNING, STAGED, OLD, BUILT_IN);
  await fx.system(SYSTEM);
});
afterEach(() => fx.dispose());

/** All three generations; `more` is in `current` too. */
async function generations(...more: readonly string[]): Promise<void> {
  const specs = (...names: readonly string[]) => names.map((name) => `${name}@1.0.0`);
  await fx.generation('gen-0006', specs(OLD));
  await fx.generation('gen-0007', specs(A, RUNNING, ...more));
  await fx.generation('gen-0008', specs(A, STAGED));
  await fx.link('previous', 'gen-0006');
  await fx.link('current', 'gen-0007');
  await fx.link('next', 'gen-0008');
}

describe('[04 §9.2] replacing a broken plugins.json', () => {
  it('[04 §9.2] enable: every other package of the system root and the three generations is disabled', async () => {
    await generations();
    await fx.writePluginsJson(BROKEN);

    expect(await fx.change('enable', A)).toMatchObject(WRITTEN);

    expect(await fx.list()).toEqual([RUNNING, STAGED, OLD, SYSTEM]);
  });

  it('[04 §9.2] disable: the same list, with the package', async () => {
    await generations();
    await fx.writePluginsJson(BROKEN);

    expect(await fx.change('disable', A)).toMatchObject(WRITTEN);

    expect(await fx.list()).toEqual([A, RUNNING, STAGED, OLD, SYSTEM]);
  });

  it.each<[string, () => Promise<void>]>([
    ['does not parse', () => fx.writePluginsJson(BROKEN)],
    ['has another shape', () => fx.writePluginsJson('{ "disabled": "@bee/running" }')],
    ['cannot be read', () => fx.unreadable()],
  ])('[04 §9.2] a file that %s is replaced by a healthy one', async (_what, breakIt) => {
    await generations();
    await breakIt();
    expect(await readPluginsJson(fx.target.stateDir)).toMatchObject({ ok: false });

    expect(await fx.change('enable', A)).toMatchObject(WRITTEN);

    expect(await readPluginsJson(fx.target.stateDir)).toMatchObject({ ok: true });
    expect(await fx.list()).toEqual([RUNNING, STAGED, OLD, SYSTEM]);
  });

  it('[04 §9.2] no built-in is in the list, also with a user copy of one', async () => {
    await generations(BUILT_IN);
    await fx.writePluginsJson(BROKEN);

    expect(await fx.change('disable', A)).toMatchObject(WRITTEN);

    expect(await fx.list()).toEqual([A, RUNNING, STAGED, OLD, SYSTEM]);
  });

  it('[04 §9.2] a package in two generations is in the list once', async () => {
    await generations();
    await fx.writePluginsJson(BROKEN);

    expect(await fx.change('enable', RUNNING)).toMatchObject(WRITTEN);

    expect(await fx.list()).toEqual([A, STAGED, OLD, SYSTEM]);
  });

  it('[04 §9.2] without any generation the list holds the system packages only', async () => {
    const other = '@sun/other';
    await fx.system(other);
    await fx.writePluginsJson(BROKEN);

    expect(await fx.change('enable', SYSTEM)).toMatchObject(WRITTEN);

    expect(await fx.list()).toEqual([other]);
  });
});

describe('[03 §2.5] which names a broken plugins.json takes', () => {
  it('[03 §2.5] enable of a name in no root is taken: the file may hold it', async () => {
    await generations();
    await fx.writePluginsJson(BROKEN);

    expect(await fx.change('enable', GONE)).toMatchObject(WRITTEN);

    expect(await fx.list()).toEqual([A, RUNNING, STAGED, OLD, SYSTEM]);
  });

  it('[03 §2.5] disable of a name in no root is `unknown-package`, the file stays broken', async () => {
    await generations();
    await fx.writePluginsJson(BROKEN);
    const before = await fx.snapshot();

    expect(await fx.change('disable', GONE)).toMatchObject({ ok: false, kind: 'unknown-package' });

    expect(await fx.snapshot()).toEqual(before);
    expect(fx.isLockFree()).toBe(true);
  });

  it.each(CHANGES)(
    '[03 §2.5] %s of a built-in is `builtin`, the file stays broken',
    async (change) => {
      await generations();
      await fx.writePluginsJson(BROKEN);
      const before = await fx.snapshot();

      expect(await fx.change(change, BUILT_IN)).toMatchObject({ ok: false, kind: 'builtin' });

      expect(await fx.snapshot()).toEqual(before);
      expect(fx.isLockFree()).toBe(true);
    },
  );

  it('[03 §2.5] the caller sees the new list applied; its refusal leaves the broken file', async () => {
    await generations();
    await fx.writePluginsJson(BROKEN);
    const before = await fx.snapshot();
    const seen: unknown[] = [];

    const result = await fx.change('enable', A, ({ current, next }) => {
      seen.push(statuses(current), statuses(next));
      seen.push(current.pluginsJsonProblem, next?.pluginsJsonProblem);
      return 'discard';
    });

    expect(result).toMatchObject({ ok: true, outcome: 'discarded' });
    expect(seen).toEqual([
      { [A]: 'active', [RUNNING]: 'disabled', [SYSTEM]: 'disabled' },
      { [A]: 'active', [STAGED]: 'disabled', [SYSTEM]: 'disabled' },
      undefined,
      undefined,
    ]);
    expect(await fx.snapshot()).toEqual(before);
  });
});
