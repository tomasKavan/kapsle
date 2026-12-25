import type { Value } from '@kapsle/client';
import { createKit, type Response } from '@kapsle/module-sdk';
import type { FakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import type { RefChoice } from './ref-choice.js';
import type { RefType } from './ref-type.js';
import { boot, fatalsOf } from './testing/bind-fixtures.js';
import { answer, send } from './testing/dispatch-fixtures.js';

const { Values } = createKit('device');

const source = (filter?: Value) =>
  Values.string({
    ref: { type: 'acme.source', ...(filter === undefined ? {} : { filter }) },
  });
const room = Values.string({ ref: { type: 'acme.room' } });

const choice = (id: string | number): RefChoice => ({ id, label: String(id) });

/** A ref type without `has`, whose objects are `ids`. */
const listed = (...ids: (string | number)[]) => ({
  list: vi.fn<RefType['list']>(() => Promise.resolve(ids.map(choice))),
});

/** A ref type with `has`, whose objects are `ids`; `list` answers nothing. */
const indexed = (...ids: (string | number)[]) => ({
  list: vi.fn<RefType['list']>(() => Promise.resolve([])),
  has: vi.fn<NonNullable<RefType['has']>>((id) => ids.includes(id)),
});

/** A kit with `ref` registered as `acme.source`. */
function withSource(ref: RefType) {
  const booted = boot();
  booted.kit.registerRefType('acme.source', ref);
  return booted;
}

const refsCall = (ctx: FakeContext, payload: Value): Promise<Response> =>
  send(ctx, 'CALL', '$refs', { payload });

/** A failure at `path` whose detail names the type and the id. */
const unresolved = (path: (string | number)[], id: string | number, type = 'acme.source') => {
  const detail: unknown = expect.stringMatching(new RegExp(`${type}.*${String(id)}`));
  return { path, detail };
};

describe('refs: CALL $refs', () => {
  const choices: readonly RefChoice[] = [
    { id: 'a', label: 'Sensor A', path: 'Ground / Hall' },
    { id: 7, label: { en: 'Sensor B', cs: 'Čidlo B' } },
  ];

  it('[09 §8] CALL $refs answers what list() resolves: id, label, path', async () => {
    const { ctx, kit } = withSource({ list: () => Promise.resolve(choices) });
    kit.attach();

    expect(answer(await refsCall(ctx, { type: 'acme.source' }))).toStrictEqual({ body: choices });
  });

  it('[09 §8] the filter of the request reaches list(); without one, undefined', async () => {
    const ref = listed('a');
    const { ctx, kit } = withSource(ref);
    kit.attach();

    await refsCall(ctx, { type: 'acme.source', filter: { kinds: ['unipi.di'] } });
    await refsCall(ctx, { type: 'acme.source' });

    expect(ref.list.mock.calls).toStrictEqual([[{ kinds: ['unipi.di'] }], [undefined]]);
  });

  it('[09 §8] $refs of an unknown type is bad-payload', async () => {
    const { ctx, kit } = withSource(listed('a'));
    kit.attach();

    expect(answer(await refsCall(ctx, { type: 'acme.none' }))).toEqual({ error: 'bad-payload' });
  });
});

describe('refs: registration', () => {
  it('[09 §8] registering one type twice is fatal', () => {
    const { ctx, kit } = withSource(listed('a'));
    expect(ctx.fatal).toEqual([]);

    const fatals = fatalsOf(ctx, () => {
      kit.registerRefType('acme.source', listed('b'));
    });

    expect(fatals).not.toEqual([]);
  });
});

describe('refs: checkRefs', () => {
  const nested = Values.struct({
    name: Values.string(),
    outer: Values.struct({ inner: Values.struct({ source: source() }) }),
  });
  const nestedValue = (id: string): Value => ({ name: 'n', outer: { inner: { source: id } } });

  const many = Values.struct({
    sources: Values.struct({ button: Values.array(source()) }),
    main: source(),
  });

  it('[09 §8] a value whose refs all resolve gives no failure', async () => {
    const { kit } = withSource(indexed('a', 'b'));

    const failures = await kit.checkRefs(many.schema, {
      sources: { button: ['a', 'b'] },
      main: 'a',
    });

    expect(failures).toEqual([]);
  });

  it('[09 §8] unresolved ref in nested structs: path and detail', async () => {
    const { kit } = withSource(indexed('a'));

    const failures = await kit.checkRefs(nested.schema, nestedValue('gone'));

    expect(failures).toEqual([unresolved(['outer', 'inner', 'source'], 'gone')]);
  });

  it('[09 §8] unresolved refs in an array: the index is in the path', async () => {
    const { kit } = withSource(indexed('a'));

    const failures = await kit.checkRefs(many.schema, {
      sources: { button: ['a', 'gone'] },
      main: 'a',
    });

    expect(failures).toEqual([unresolved(['sources', 'button', 1], 'gone')]);
  });

  it('[09 §8] every unresolved ref is reported, not only the first', async () => {
    const { kit } = withSource(indexed('a'));

    const failures = await kit.checkRefs(many.schema, {
      sources: { button: ['x1', 'a', 'x2'] },
      main: 'x3',
    });

    expect(failures).toHaveLength(3);
    expect(failures).toEqual(
      expect.arrayContaining([
        unresolved(['sources', 'button', 0], 'x1'),
        unresolved(['sources', 'button', 2], 'x2'),
        unresolved(['main'], 'x3'),
      ]),
    );
  });

  it('[09 §8] a ref in a record value: the key is in the path (§3.13)', async () => {
    const { kit } = withSource(indexed('a'));
    const type = Values.struct({ by: Values.record(source()) });

    const failures = await kit.checkRefs(type.schema, { by: { left: 'a', right: 'gone' } });

    expect(failures).toEqual([unresolved(['by', 'right'], 'gone')]);
  });

  it('[09 §8] a ref in a union member: the variant name is not in the path (§3.13)', async () => {
    const { kit } = withSource(indexed('a'));
    const type = Values.struct({
      input: Values.union('mode', {
        wired: Values.struct({ source: source() }),
        off: Values.struct({}),
      }),
    });

    const failures = await kit.checkRefs(type.schema, {
      input: { mode: 'wired', source: 'gone' },
    });

    expect(failures).toEqual([unresolved(['input', 'source'], 'gone')]);
  });

  it('[09 §8] a ref in a record union variant: the tag is not read as an entry (§3.13)', async () => {
    // the tag's value, `many`, is no source
    const { kit } = withSource(indexed('a'));
    const type = Values.struct({
      input: Values.union('mode', {
        many: Values.record(source()),
        off: Values.struct({}),
      }),
    });

    const failures = await kit.checkRefs(type.schema, {
      input: { mode: 'many', left: 'a', right: 'gone' },
    });

    expect(failures).toEqual([unresolved(['input', 'right'], 'gone')]);
  });

  it('[09 §8] has() gets the id and the filter of the schema; list() not called', async () => {
    const ref = indexed('a', 'b');
    const { kit } = withSource(ref);
    const type = Values.struct({ one: source({ kinds: ['unipi.di'] }), two: source() });

    const failures = await kit.checkRefs(type.schema, { one: 'a', two: 'b' });

    expect(failures).toEqual([]);
    expect(ref.has.mock.calls).toHaveLength(2);
    expect(ref.has.mock.calls).toEqual(
      expect.arrayContaining([
        ['a', { kinds: ['unipi.di'] }],
        ['b', undefined],
      ]),
    );
    expect(ref.list).not.toHaveBeenCalled();
  });

  it('[09 §8] without has(), an id is looked up in list(filter)', async () => {
    // `a` exists among the `di` objects only
    const list = vi.fn<RefType['list']>((filter) =>
      Promise.resolve(filter === 'di' ? [choice('a')] : [choice('b')]),
    );
    const { kit } = withSource({ list });
    const type = Values.struct({ one: source('di'), two: source('do') });

    const failures = await kit.checkRefs(type.schema, { one: 'a', two: 'a' });

    expect(failures).toEqual([unresolved(['two'], 'a')]);
  });

  it('[09 §8] without has(), list() runs once per type and filter', async () => {
    const sources = listed('a', 'b');
    const rooms = listed('hall');
    const { kit } = withSource(sources);
    kit.registerRefType('acme.room', rooms);
    const type = Values.struct({
      plain: Values.array(source()),
      // two members with equal filters, each with an object of its own
      one: source({ kinds: ['di'] }),
      two: source({ kinds: ['di'] }),
      other: source({ kinds: ['do'] }),
      rooms: Values.array(room),
    });

    const failures = await kit.checkRefs(type.schema, {
      plain: ['a', 'b', 'a'],
      one: 'a',
      two: 'b',
      other: 'a',
      rooms: ['hall', 'hall'],
    });

    expect(failures).toEqual([]);
    expect(sources.list.mock.calls).toHaveLength(3);
    expect(sources.list.mock.calls).toEqual(
      expect.arrayContaining([[undefined], [{ kinds: ['di'] }], [{ kinds: ['do'] }]]),
    );
    expect(rooms.list.mock.calls).toStrictEqual([[undefined]]);
  });

  it('[09 §8] numeric ids resolve the same way (§3.13)', async () => {
    const { kit } = withSource(listed(1, 2));
    kit.registerRefType('acme.slot', indexed(3));
    const type = Values.struct({
      sources: Values.array(Values.uint16({ ref: { type: 'acme.source' } })),
      slots: Values.array(Values.uint16({ ref: { type: 'acme.slot' } })),
    });

    const failures = await kit.checkRefs(type.schema, { sources: [1, 99], slots: [3, 98] });

    expect(failures).toHaveLength(2);
    expect(failures).toEqual(
      expect.arrayContaining([
        unresolved(['sources', 1], 99),
        unresolved(['slots', 1], 98, 'acme.slot'),
      ]),
    );
  });

  it('[09 §8] an omitted optional ref member is no failure (06 §4)', async () => {
    const ref = indexed('a');
    const { kit } = withSource(ref);
    const type = Values.struct({ main: source(), spare: Values.optional(source()) });

    const failures = await kit.checkRefs(type.schema, { main: 'a' });

    expect(failures).toEqual([]);
    expect(ref.has.mock.calls).toStrictEqual([['a', undefined]]);
  });

  it('[09 §8] a later checkRefs() lists again, objects change at runtime (§3.13)', async () => {
    let objects = [choice('a')];
    const { kit } = withSource({ list: () => Promise.resolve(objects) });
    const type = Values.struct({ main: source() });
    expect(await kit.checkRefs(type.schema, { main: 'a' })).toEqual([]);

    objects = [choice('b')];

    expect(await kit.checkRefs(type.schema, { main: 'a' })).toEqual([unresolved(['main'], 'a')]);
  });

  it.each([
    ['the value holds such a ref', Values.struct({ main: source(), room }), { room: 'hall' }],
    ['the member is omitted', Values.struct({ main: source(), room: Values.optional(room) }), {}],
    [
      'the array is empty',
      Values.struct({ main: source(), room: Values.array(room) }),
      { room: [] },
    ],
    [
      'the record is empty',
      Values.struct({ main: source(), room: Values.record(room) }),
      { room: {} },
    ],
    [
      'another union variant is chosen',
      Values.struct({
        main: source(),
        room: Values.union('mode', {
          picked: Values.struct({ room }),
          none: Values.struct({}),
        }),
      }),
      { room: { mode: 'none' } },
    ],
  ])(
    '[09 §8] a schema naming an unregistered type makes checkRefs() reject: %s',
    async (_case, type, rest) => {
      const { kit } = withSource(indexed('a'));
      // the registered type alone is fine
      expect(await kit.checkRefs(source().schema, 'a')).toEqual([]);

      await expect(kit.checkRefs(type.schema, { main: 'a', ...rest })).rejects.toThrow();
    },
  );
});
