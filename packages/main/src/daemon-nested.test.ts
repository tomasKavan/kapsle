// `nested` of the snapshot: the plugins inside the entries `config` shows (03 §2.2, 04 §8).
import { writeFile } from 'node:fs/promises';
import type { ControlSnapshot, Entry, InstanceKey, Value } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Daemon } from './daemon.js';
import { ApplyHarness, ok, type Entries } from './testing/apply-fixtures.js';
import { installModules } from './testing/module-fixtures.js';

let h: ApplyHarness;

beforeEach(async () => {
  h = await ApplyHarness.create();
  await installModules(h.builtInRoot, ['module-nested']);
});

afterEach(async () => {
  await h.dispose();
});

type Body = Readonly<Record<string, Value>>;
type Nested = Readonly<Record<string, readonly string[]>>;

const LINKING = 'linking-part';
const OTHER = 'other-part';

const part = (use: string, config: Body = {}) => ({ use, config });

/** An entry of `module-nested`; its member `part` is required. */
const holding = (use: string, config: Body = {}, more: Body = {}): Entry => ({
  type: 'module-nested',
  part: part(use, config),
  ...more,
});

/** No `name`, so invalid. */
const BAD: Entry = { type: 'module-ok' };
const BROKEN_YAML = 'drivers: {\n';

const config = (): ControlSnapshot['config'] => h.control.snapshot().config;

/** The plugins per key as `kind id`, sorted: the design gives the list no order. */
const named = ({ nested }: ControlSnapshot): Nested =>
  Object.fromEntries(
    Object.entries(nested).map(([key, plugins]) => [
      key,
      plugins.map(({ kind, id }) => `${kind} ${id}`).sort(),
    ]),
  );

const shown = (): Nested => named(h.control.snapshot());

/** What `named` gives for plugins of the fixture kind. */
const parts = (...ids: string[]): string[] => ids.map((id) => `fixture-part ${id}`).sort();

async function started(drivers: Entries, apis: Entries = {}): Promise<Daemon> {
  await h.writeStatic();
  await h.writeDynamic({ revision: 1, drivers, apis });
  return h.start();
}

const handEdit = (drivers: Entries): Promise<void> =>
  h.files.writeDynamic({ revision: h.revision, drivers });

/** Every snapshot pushed from now on. */
function pushed(): ControlSnapshot[] {
  const all: ControlSnapshot[] = [];
  h.control.onChange((snapshot) => all.push(snapshot));
  return all;
}

/** Each snapshot of `revision` in `seen` names `expected`, so `nested` never lags `config`. */
function expectPushed(seen: readonly ControlSnapshot[], revision: number, expected: Nested): void {
  const those = seen.filter((snapshot) => snapshot.config.revision === revision);
  expect(those).not.toEqual([]);
  for (const snapshot of those) expect(named(snapshot)).toEqual(expected);
}

describe('nested: the plugins of an entry', () => {
  it('[03 §8] an entry with a nested plugin has it under its key', async () => {
    await started({ A: holding(LINKING) });

    expect(h.control.snapshot().nested).toEqual({
      'drivers.A': [{ kind: 'fixture-part', id: LINKING }],
    });
  });

  it('[03 §8] a plugin nested in a nested one is there too', async () => {
    await started({ A: holding(LINKING, { child: part(OTHER) }) });

    expect(shown()).toEqual({ 'drivers.A': parts(LINKING, OTHER) });
  });

  it.each([
    ['is unknown', 'acme.none'],
    ['fails to load', 'module-load-fails'],
  ])('[03 §8] an entry whose `type` %s has no key', async (_, type) => {
    await started({ A: holding(LINKING), GONE: { ...holding(OTHER), type } });

    expect(config().drivers['GONE']).toMatchObject({ state: 'left-out' });
    expect(shown()).toEqual({ 'drivers.A': parts(LINKING) });
  });

  it('[03 §2.2] an entry without a nested plugin has no key', async () => {
    // `NONE` could hold one, `PLAIN` could not
    await started({ A: holding(LINKING), PLAIN: ok('plain'), NONE: { type: 'module-nested' } });

    expect(Object.keys(config().drivers).sort()).toEqual(['A', 'NONE', 'PLAIN']);
    expect(shown()).toEqual({ 'drivers.A': parts(LINKING) });
  });

  it.each<[string, Body]>([
    ['another member', { extra: part(OTHER) }],
    ['an array', { list: [part(OTHER)] }],
    ['a record', { named: { one: part(OTHER) } }],
    ['a union', { choice: { mode: 'chosen', part: part(OTHER) } }],
  ])('[04 §8] a plugin in %s is found', async (_, more) => {
    await started({ A: holding(LINKING, {}, more) });

    expect(config().drivers['A']).toMatchObject({ state: 'active' });
    expect(shown()).toEqual({ 'drivers.A': parts(LINKING, OTHER) });
  });

  it('[04 §8] a nested plugin with no `config` written is named', async () => {
    await started({ A: { type: 'module-nested', part: { use: LINKING } } });

    expect(shown()).toEqual({ 'drivers.A': parts(LINKING) });
  });

  it.each([
    ['fails to load', 'broken-part'],
    ['is unknown', 'gone-part'],
  ])('[03 §2.3] a nested plugin that %s is named', async (_, use) => {
    await started({ A: holding(use) });

    expect(config().drivers['A']).toMatchObject({ state: 'left-out' });
    expect(shown()).toEqual({ 'drivers.A': parts(use) });
  });

  it('[03 §4] an item has only `kind` and `id`, no config value, secret or not', async () => {
    const values = { pin: 'typed-p1n', resource: 'plain-resource' };
    await started({
      A: holding(LINKING, { ...values, child: part(OTHER, values) }),
      B: holding('gone-part', values),
    });

    const { nested } = h.control.snapshot();

    expect(Object.keys(nested).sort()).toEqual(['drivers.A', 'drivers.B']);
    for (const item of Object.values(nested).flat()) {
      expect(Object.keys(item).sort()).toEqual(['id', 'kind']);
    }
    expect(JSON.stringify(nested)).not.toContain('typed-p1n');
    expect(JSON.stringify(nested)).not.toContain('plain-resource');
  });
});

describe('nested: the entries `config` shows', () => {
  it('[03 §2.2] static and dynamic ones, drivers and apis, also with the same id', async () => {
    await h.writeStatic({ drivers: { S: holding(LINKING) }, apis: { T: holding(OTHER) } });
    await h.writeDynamic({
      revision: 1,
      drivers: { X: holding(LINKING) },
      apis: { X: holding(OTHER) },
    });
    await h.start();

    expect(shown()).toEqual({
      'drivers.S': parts(LINKING),
      'apis.T': parts(OTHER),
      'drivers.X': parts(LINKING),
      'apis.X': parts(OTHER),
    });
  });

  it('[03 §2.2] a left-out entry has its key', async () => {
    // the rule of the part rejects 13
    await started({ OUT: holding(LINKING, { unitId: 13 }) });

    expect(config().drivers['OUT']).toMatchObject({ state: 'left-out' });
    expect(shown()).toEqual({ 'drivers.OUT': parts(LINKING) });
  });

  it('[03 §2.2] an id in both files has the plugins of the static entry', async () => {
    await h.writeStatic({ drivers: { S: holding(LINKING), PLAIN: ok('plain') } });
    await h.writeDynamic({
      revision: 1,
      drivers: { S: holding(OTHER), PLAIN: holding(OTHER) },
    });
    await h.start();

    expect(config().drivers['S']).toMatchObject({ source: 'static' });
    expect(config().drivers['PLAIN']).toMatchObject({ source: 'static' });
    expect(shown()).toEqual({ 'drivers.S': parts(LINKING) });
  });

  it('[03 §2.2] an entry `config` does not show has no key', async () => {
    await h.writeStatic();
    // `thread` is no placement, so `RUN` is no valid `Entry` (03 §3.1)
    const drivers = { A: holding(LINKING), RUN: { ...holding(OTHER), run: 'thread' } };
    await h.writeDynamic({ revision: 1, drivers });
    await h.start();

    expect(Object.keys(config().drivers)).toEqual(['A']);
    expect(shown()).toEqual({ 'drivers.A': parts(LINKING) });
  });
});

describe('nested: follows the reading', () => {
  /** `A` gets a plugin inside its own, `B` another one, `C` goes, `NEW` comes. */
  const BEFORE: Entries = { A: holding(LINKING), B: holding(LINKING), C: holding(OTHER) };
  const AFTER: Entries = {
    A: holding(LINKING, { child: part(OTHER) }),
    B: holding(OTHER),
    NEW: holding(LINKING),
  };
  const NAMED_BEFORE: Nested = {
    'drivers.A': parts(LINKING),
    'drivers.B': parts(LINKING),
    'drivers.C': parts(OTHER),
  };
  const NAMED_AFTER: Nested = {
    'drivers.A': parts(LINKING, OTHER),
    'drivers.B': parts(OTHER),
    'drivers.NEW': parts(LINKING),
  };

  async function running(): Promise<{ daemon: Daemon; seen: ControlSnapshot[] }> {
    const daemon = await started(BEFORE);
    expect(shown()).toEqual(NAMED_BEFORE);
    return { daemon, seen: pushed() };
  }

  it('[03 §8] a hand edit no reload has read is there once an apply found it', async () => {
    const { seen } = await running();
    await handEdit(AFTER);

    const result = await h.apply({ drivers: { set: { D: ok('d') } } });

    expect(result).toMatchObject({ outcome: 'invalid', issues: [{ rule: 'conflict' }] });
    expect(shown()).toEqual(NAMED_AFTER);
    expectPushed(seen, 2, NAMED_AFTER);
  });

  it('[03 §2.2] an accepted reload: plugins added, changed and removed', async () => {
    const { daemon, seen } = await running();
    await handEdit(AFTER);

    expect(await daemon.reload()).toMatchObject({ ok: true });

    expect(shown()).toEqual(NAMED_AFTER);
    expectPushed(seen, 2, NAMED_AFTER);
  });

  it('[03 §2.2] an apply: plugins added, changed and removed', async () => {
    const { seen } = await running();

    const { revision } = await h.applied({ drivers: { set: AFTER, remove: ['C'] } });

    expect(shown()).toEqual(NAMED_AFTER);
    expectPushed(seen, revision, NAMED_AFTER);
  });

  it('[03 §2.3] a rejected reload: those of the files as read', async () => {
    const { daemon, seen } = await running();
    await handEdit({ ...AFTER, BAD });

    expect((await daemon.reload()).ok).toBe(false);

    // `C` still runs, but `config` no longer shows it
    const keys: InstanceKey[] = h.control.snapshot().instances.map(({ key }) => key);
    expect(keys).toContain('drivers.C');
    expect(shown()).toEqual(NAMED_AFTER);
    expectPushed(seen, 2, NAMED_AFTER);
  });

  it('[03 §2.3] a dynamic file that stops parsing: they stay', async () => {
    const { daemon, seen } = await running();
    await writeFile(h.files.dynamic, BROKEN_YAML);

    expect((await daemon.reload()).ok).toBe(false);

    expect(config().revision).toBe(0);
    expect(shown()).toEqual(NAMED_BEFORE);
    expectPushed(seen, 0, NAMED_BEFORE);
  });

  it('[03 §2.3] a static file that stops parsing: they stay, the dynamic file is not read', async () => {
    const { daemon, seen } = await running();
    await handEdit(AFTER);
    await h.writeStaticText('main: {\n');

    expect((await daemon.reload()).ok).toBe(false);

    expect(shown()).toEqual(NAMED_BEFORE);
    expectPushed(seen, 1, NAMED_BEFORE);
  });
});
