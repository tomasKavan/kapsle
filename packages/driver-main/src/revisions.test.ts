import { Values, type DynamicFile, type Entry } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { body, bootConfig, tempStateDir, type StateDir } from './testing/config-fixtures.js';
import { call, failure, member, type Booted } from './testing/main-fixtures.js';

const A: Entry = { type: 'acme.thing', host: 'a' };
const B: Entry = { type: 'acme.thing', host: 'b' };
const WS: Entry = { type: 'ws', drivers: ['*'] };

const file = (revision: number, patch: Partial<DynamicFile> = {}): DynamicFile => ({
  revision,
  drivers: {},
  apis: {},
  ...patch,
});

const day = (n: number) => new Date(Date.UTC(2026, 0, n, 12, 0, 0));
const wire = (at: Date) => Values.timestamp().codec.encode(at);

describe('revisions and revision', () => {
  let state: StateDir;
  beforeEach(async () => {
    state = await tempStateDir();
  });
  afterEach(() => state.remove());

  const boot = () => bootConfig(undefined, { stateDir: state.path });

  /** `revisions`, each `changed` sorted: its order is not specified. */
  async function list(booted?: Booted) {
    const result = body(await call(booted ?? (await boot()), 'revisions'));
    if (!Array.isArray(result)) throw new Error('revisions answers no list');
    return result.map((item: unknown) => {
      const changed = member(item, 'changed');
      return {
        revision: member(item, 'revision'),
        at: member(item, 'at'),
        changed: Array.isArray(changed) ? changed.map(String).sort() : changed,
      };
    });
  }

  it('[03 §8] revision answers the kept copy, refs and hidden as written', async () => {
    const kept = file(5, {
      drivers: {
        EXT: { type: 'acme.thing', password: { $secret: 'r1' } },
        wm: { type: 'acme.wm3f', host: { $secret: 'hidden' } },
      },
      apis: { ws: WS },
    });
    await state.revision(kept);
    await state.revision(file(6));

    const res = await call(await boot(), 'revision', { revision: 5 });

    expect(body(res)).toEqual(kept);
  });

  it('[03 §8] a pruned revision is unknown-revision', async () => {
    await state.revision(file(5));

    const res = await call(await boot(), 'revision', { revision: 3 });

    expect(failure(res)).toBe('unknown-revision');
  });

  it('[03 §8] revisions is newest first, at is the modification time of the copy', async () => {
    await state.revision(file(9), day(3));
    await state.revision(file(10), day(2));
    await state.revision(file(11), day(1));

    expect((await list()).map(({ revision, at }) => ({ revision, at }))).toEqual([
      { revision: 11, at: wire(day(1)) },
      { revision: 10, at: wire(day(2)) },
      { revision: 9, at: wire(day(3)) },
    ]);
  });

  it('[03 §8] changed holds the added, changed and removed since the older copy', async () => {
    await state.revision(file(5, { drivers: { same: A, changed: A, removed: A } }));
    await state.revision(file(6, { drivers: { same: A, changed: B, added: A }, apis: { ws: WS } }));

    const [newest] = await list();

    expect(newest?.changed).toEqual(
      ['apis.ws', 'drivers.added', 'drivers.changed', 'drivers.removed'].sort(),
    );
  });

  it('[03 §8] changed is [] for the oldest once older ones are pruned', async () => {
    await state.revision(file(5, { drivers: { EXT: A } }));
    await state.revision(file(6, { drivers: { EXT: B } }));

    expect((await list()).map(({ changed }) => changed)).toEqual([['drivers.EXT'], []]);
  });

  it('[03 §8] changed of revision 1 lists all its entries', async () => {
    await state.revision(file(1, { drivers: { EXT: A }, apis: { ws: WS } }));

    expect((await list()).map(({ changed }) => changed)).toEqual([['apis.ws', 'drivers.EXT']]);
  });

  it('[03 §2.4] without a kept copy revisions is []', async () => {
    expect(await list()).toEqual([]);
  });

  /** The driver while `main` names these copies as `unmoved` (03 §4). */
  const bootUnmoved = (...unmoved: number[]) =>
    bootConfig(undefined, { stateDir: state.path, unmoved });

  /** Copies of these revisions, each with another host of `drivers.EXT`. */
  async function keep(...revisions: number[]) {
    for (const revision of revisions) {
      await state.revision(file(revision, { drivers: { EXT: { ...A, host: String(revision) } } }));
    }
  }

  const numbers = async (booted: Booted) => (await list(booted)).map(({ revision }) => revision);

  it('[03 §8] with unmoved [7], revisions has no 7', async () => {
    await keep(6, 7, 8);

    expect(await numbers(await bootUnmoved(7))).toEqual([8, 6]);
  });

  it('[03 §8] with unmoved [7], revision of 7 is unknown-revision', async () => {
    await keep(7);

    const res = await call(await bootUnmoved(7), 'revision', { revision: 7 });

    expect(failure(res)).toBe('unknown-revision');
  });

  it('[03 §4] every unmoved copy is left out, the others stay listed and readable', async () => {
    await keep(5, 6, 7, 8);
    const booted = await bootUnmoved(6, 7);

    expect(await numbers(booted)).toEqual([8, 5]);
    for (const revision of [6, 7]) {
      expect(failure(await call(booted, 'revision', { revision }))).toBe('unknown-revision');
    }
    for (const revision of [5, 8]) {
      const res = await call(booted, 'revision', { revision });
      expect(body(res)).toMatchObject({ revision });
    }
  });

  it('[03 §2.4] changed compares with the next older copy that counts as kept', async () => {
    await state.revision(file(6, { drivers: { EXT: A } }));
    await state.revision(file(7, { drivers: { EXT: B } }));
    await state.revision(file(8, { drivers: { EXT: B } }));

    const [newest] = await list(await bootUnmoved(7));

    expect(newest?.changed).toEqual(['drivers.EXT']);
  });

  it('[03 §2.4] changed is [] when every older copy is unmoved', async () => {
    await keep(6, 7, 8);

    const listed = await list(await bootUnmoved(6, 7));

    expect(listed.map(({ revision, changed }) => ({ revision, changed }))).toEqual([
      { revision: 8, changed: [] },
    ]);
  });

  it('[03 §4] unmoved that arrives by onChange applies to the next call', async () => {
    await keep(6, 7);
    const booted = await boot();
    expect(await numbers(booted)).toEqual([7, 6]);

    booted.control.set({ unmoved: [7] });

    expect(await numbers(booted)).toEqual([6]);
    const res = await call(booted, 'revision', { revision: 7 });
    expect(failure(res)).toBe('unknown-revision');
  });

  it('[03 §4] once unmoved is gone, the copy is listed and readable again', async () => {
    await keep(6, 7);
    const booted = await bootUnmoved(7);
    expect(await numbers(booted)).toEqual([6]);

    booted.control.set({ unmoved: [] });

    expect(await numbers(booted)).toEqual([7, 6]);
    const res = await call(booted, 'revision', { revision: 7 });
    expect(body(res)).toMatchObject({ revision: 7 });
  });
});
