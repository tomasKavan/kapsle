import { millis, type Entry } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import {
  APPLIED,
  asked,
  body,
  bootConfig,
  candidate,
  configRegistry,
  issuesOf,
  reading,
  view,
} from './testing/config-fixtures.js';
import { call, callWithDeadline, settle, type Booted } from './testing/main-fixtures.js';

const BROKEN: Entry = { type: 'acme.broken', host: 'a' };
const THING: Entry = { type: 'acme.thing' };

const withBroken = reading({
  drivers: { old: view(BROKEN, 'dynamic', 'left-out'), EXT: view(THING) },
});

const set = (id: string, entry: Entry) => ({ baseRevision: 41, drivers: { set: { [id]: entry } } });

const rule = (name: string, id: string, namespace = 'drivers') => ({
  code: 'rule',
  rule: name,
  at: [namespace, id],
});

/** The plugins the driver imported, its own devices aside. */
const imported = ({ ctx }: Booted) => ctx.plugins.loads.filter(([kind]) => kind !== 'device');

async function invalidApply(booted: Booted, changeset: ReturnType<typeof set>): Promise<unknown[]> {
  const result = body(await call(booted, 'apply', changeset));
  expect(result).toMatchObject({ outcome: 'invalid' });
  expect(asked(booted, 'apply')).toEqual([]);
  return issuesOf(result);
}

describe('the probe of the candidate', () => {
  it('[03 §8] a left-out entry whose plugin throws, not changed, is in the candidate', async () => {
    const booted = await bootConfig(withBroken);

    const res = await call(booted, 'apply', set('new', THING));

    expect(body(res)).toEqual(APPLIED);
    expect(candidate(booted).drivers).toEqual({ old: BROKEN, EXT: THING, new: THING });
    expect(imported(booted)).not.toContainEqual(['driver', 'acme.broken']);
  });

  it('[03 §8] the same entry changed is an issue on it, and main is not asked', async () => {
    const booted = await bootConfig(withBroken);

    const issues = await invalidApply(booted, set('old', { ...BROKEN, host: 'b' }));

    expect(issues).toEqual([rule('load-failed', 'old')]);
  });

  it('[03 §2.2] an entry set equal to the one in the reading is not probed', async () => {
    const booted = await bootConfig(withBroken);

    const res = await call(booted, 'apply', set('old', { ...BROKEN }));

    expect(body(res)).toEqual(APPLIED);
    expect(imported(booted)).not.toContainEqual(['driver', 'acme.broken']);
  });

  it.each([
    ['an unknown type', 'acme.nope', 'unknown-type'],
    ['a plugin that throws on import', 'acme.broken', 'load-failed'],
  ])('[03 §2.2] an added entry with %s is an issue', async (_, type, name) => {
    const booted = await bootConfig();

    const issues = await invalidApply(booted, set('new', { type }));

    expect(issues).toEqual([rule(name, 'new')]);
  });

  it('[03 §2.2] an import that hangs is an issue after 3 s (04 §6.2)', async () => {
    const plugins = await configRegistry();
    plugins.add('driver', 'acme.hang', {});
    const resolve = plugins.resolve.bind(plugins);
    plugins.resolve = <T>(kind: string, id: string) =>
      id === 'acme.hang' ? new Promise<T>(() => undefined) : resolve<T>(kind, id);
    const booted = await bootConfig(reading(), { plugins });
    const changeset = set('new', { type: 'acme.hang' });

    const { answer } = await callWithDeadline(booted, 'apply', changeset, 10_000);
    await booted.ctx.clock.advance(millis(2999));
    await settle();
    expect(answer()).toBeUndefined();
    await booted.ctx.clock.advance(millis(1));
    await settle();

    const res = answer();
    if (res === undefined) throw new Error('no answer after 3 s');
    expect(issuesOf(body(res))).toEqual([rule('load-failed', 'new')]);
    expect(asked(booted, 'apply')).toEqual([]);
  });

  it.each([
    ['unknown', 'acme.nope', 'unknown-type'],
    ['throwing', 'acme.bad-part', 'load-failed'],
  ])('[03 §2.2] a nested plugin that is %s is an issue', async (_, use, name) => {
    const booted = await bootConfig();

    const issues = await invalidApply(booted, set('new', { type: 'acme.thing', part: { use } }));

    expect(issues).toEqual([rule(name, 'new')]);
  });

  it('[03 §2.2] a plugin nested in a nested plugin is resolved too (04 §8)', async () => {
    const booted = await bootConfig();
    const part = { use: 'acme.part', config: { inner: { use: 'acme.bad-part' } } };

    const issues = await invalidApply(booted, set('new', { type: 'acme.thing', part }));

    expect(issues).toEqual([rule('load-failed', 'new')]);
  });

  it('[03 §2.2] api entries are probed as api, driver entries as driver', async () => {
    const booted = await bootConfig();

    const result = body(
      await call(booted, 'apply', {
        baseRevision: 41,
        drivers: { set: { a: { type: 'acme.only-api' } } },
        apis: { set: { b: { type: 'acme.only-driver' } } },
      }),
    );

    const issues = issuesOf(result);
    expect(issues).toHaveLength(2);
    expect(issues).toEqual(
      expect.arrayContaining([rule('unknown-type', 'a'), rule('unknown-type', 'b', 'apis')]),
    );

    const res = await call(booted, 'apply', {
      baseRevision: 41,
      drivers: { set: { a: { type: 'acme.only-driver' } } },
      apis: { set: { b: { type: 'acme.only-api' } } },
    });

    expect(body(res)).toEqual(APPLIED);
    expect(imported(booted)).toContainEqual(['driver', 'acme.only-driver']);
    expect(imported(booted)).toContainEqual(['api', 'acme.only-api']);
  });

  it('[03 §2.2] validate answers the issue of a failing entry, and main never sees it', async () => {
    const booted = await bootConfig();

    const res = await call(booted, 'validate', set('new', { type: 'acme.broken' }));

    expect(issuesOf(body(res))).toEqual([rule('load-failed', 'new')]);
    expect(booted.control.calls).toEqual([]);
  });
});
