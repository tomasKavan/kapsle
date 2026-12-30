import type { Entry, Issue } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ApplyHarness, ok, type Changes, type Entries } from './testing/apply-fixtures.js';

let h: ApplyHarness;

beforeEach(async () => {
  h = await ApplyHarness.create();
});

afterEach(async () => {
  await h.dispose();
});

const issueAt = (path: readonly (string | number)[], keys: object = {}): unknown =>
  expect.objectContaining({ path, ...keys });

/** Static `PLC`, dynamic `A`. */
async function started(): Promise<void> {
  await h.writeStatic({ drivers: { PLC: ok('plc') } });
  await h.writeDynamic({ revision: 1, drivers: { A: ok('a') } });
  await h.start();
}

/** The issues of a refused apply, after the check that nothing was written or called. */
async function refused(changes: Changes): Promise<readonly Issue[]> {
  const files = await h.configFiles();
  const calls = h.runners.calls.length;
  const issues = await h.refused(changes);
  expect(await h.configFiles()).toEqual(files);
  expect(h.runners.calls).toHaveLength(calls);
  return issues;
}

const driver = (id: string, entry: Entry): Changes => ({ drivers: { set: { [id]: entry } } });
const api = (id: string, entry: Entry): Changes => ({ apis: { set: { [id]: entry } } });

describe('apply: checks', () => {
  it.each([
    ['added', 'NEW'],
    ['changed', 'A'],
  ])('[03 §2.4] an %s entry with a body issue is `invalid`', async (_what, id) => {
    await started();

    expect(await refused(driver(id, { type: 'module-ok' }))).toContainEqual(
      issueAt(['drivers', id, 'name']),
    );
  });

  it.each([
    ['added', 'NEW'],
    ['changed', 'A'],
  ])('[03 §2.4] an %s entry with a `rules` issue is `invalid`', async (_what, id) => {
    await started();

    expect(await refused(driver(id, ok('forbidden')))).toContainEqual(
      issueAt(['drivers', id, 'name'], { rule: 'name-forbidden' }),
    );
  });

  it.each([
    ['module-gone', 'unknown-type'],
    ['module-load-fails', 'load-failed'],
  ])('[03 §2.4] the type `%s` is `%s`', async (type, rule) => {
    await started();

    expect(await refused(driver('NEW', { type }))).toContainEqual(
      issueAt(['drivers', 'NEW', 'type'], { code: 'rule', rule }),
    );
  });

  it('[03 §2.4] a link to no driver is `unknown-link`', async () => {
    await started();

    expect(await refused(api('ws', ok('ws', { drivers: ['NOPE'] })))).toContainEqual(
      issueAt(['apis', 'ws'], { rule: 'unknown-link' }),
    );
  });

  it('[03 §2.4] drivers that link each other are a `cycle`', async () => {
    await started();

    const issues = await refused({
      drivers: { set: { X: ok('x', { peers: ['Y'] }), Y: ok('y', { peers: ['X'] }) } },
    });

    expect(issues).toContainEqual(issueAt(['drivers', 'X'], { rule: 'cycle' }));
    expect(issues).toContainEqual(issueAt(['drivers', 'Y'], { rule: 'cycle' }));
  });

  it('[03 §2.4] a static id in the candidate is `id-collision`', async () => {
    await started();

    expect(await refused(driver('PLC', ok('other')))).toContainEqual(
      issueAt(['drivers', 'PLC'], { rule: 'id-collision' }),
    );
  });

  it.each([
    ['drivers', 'main'],
    ['drivers', 'bootstrap'],
    ['drivers', 'kv'],
    ['apis', 'main'],
    ['apis', 'bootstrap'],
  ] as const)('[03 §2.4] %s.%s is `reserved-id`', async (section, id) => {
    await started();

    expect(await refused({ [section]: { set: { [id]: ok('r') } } })).toContainEqual(
      issueAt([section, id], { rule: 'reserved-id' }),
    );
  });

  it.each(['main', 'bootstrap'])('[03 §2.4] the type `%s` is `reserved-type`', async (type) => {
    await started();

    expect(await refused(driver('NEW', { type }))).toContainEqual(
      issueAt(['drivers', 'NEW', 'type'], { rule: 'reserved-type' }),
    );
  });

  it.each<[string, { drivers?: Entries; apis?: Entries }, Entries, Entries, string[]]>([
    ['a static api', { apis: { ws: ok('ws', { drivers: ['A'] }) } }, {}, {}, ['apis', 'ws']],
    ['a static driver', { drivers: { S: ok('s', { peers: ['A'] }) } }, {}, {}, ['drivers', 'S']],
    ['a dynamic api', {}, {}, { ws: ok('ws', { drivers: ['A'] }) }, ['apis', 'ws']],
    ['a dynamic driver', {}, { D: ok('d', { peers: ['A'] }) }, {}, ['drivers', 'D']],
  ])(
    '[02 §4] removing a driver that %s links is `invalid`',
    async (_what, fixed, drivers, apis, path) => {
      await h.writeStatic(fixed);
      await h.writeDynamic({ revision: 1, drivers: { A: ok('a'), ...drivers }, apis });
      await h.start();

      expect(await refused({ drivers: { remove: ['A'] } })).toContainEqual(
        issueAt(path, { rule: 'unknown-link' }),
      );
    },
  );
});

describe('apply: left-out entries', () => {
  /** `BAD` is left out: it has no `name`. */
  const BAD: Entry = { type: 'module-ok' };

  async function withBad(): Promise<void> {
    await h.writeStatic();
    await h.writeDynamic({ revision: 1, drivers: { BAD } });
    await h.start();
  }

  it('[03 §2.4] one the candidate does not touch does not stop the apply, and stays', async () => {
    await withBad();

    const { plan } = await h.applied(driver('C', ok('c')));

    expect(plan).toEqual({ 'drivers.C': 'start' });
    expect(await h.files.readDynamic()).toMatchObject({ drivers: { BAD, C: ok('c') } });
    expect(h.control.snapshot().config.drivers['BAD']).toMatchObject({ state: 'left-out' });
  });

  it('[02 §10.7] one that is changed and still invalid is `invalid`', async () => {
    await withBad();

    expect(await refused(driver('BAD', { type: 'module-ok', port: 7 }))).toContainEqual(
      issueAt(['drivers', 'BAD', 'name']),
    );
  });

  it('[02 §10.7] one that is changed and valid is added', async () => {
    await withBad();

    const { plan } = await h.applied(driver('BAD', ok('bad')));

    expect(plan).toEqual({ 'drivers.BAD': 'start' });
    expect(h.control.snapshot().config.drivers['BAD']).toMatchObject({ state: 'active' });
    expect(h.got('BAD')).toEqual([expect.objectContaining({ name: 'bad' })]);
  });
});
