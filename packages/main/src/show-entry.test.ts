import { describe, expect, it } from 'vitest';

import type { Mapping } from './mapping.js';
import { showEntry, type ShowEntryInput } from './show-entry.js';
import { HIDDEN, ref, secretRegistry, STATIC } from './testing/secret-fixtures.js';

const show = (entry: Mapping, more: Partial<ShowEntryInput> = {}) =>
  showEntry({
    key: 'drivers.A',
    source: 'dynamic',
    entry,
    registry: secretRegistry(),
    ...more,
  });

const login = (password: Mapping | string) => ({
  use: 'login',
  config: { name: 'a', password },
});

describe('showEntry: what a schema describes', () => {
  it('[03 §4] head and non-sensitive values as written, no defaults filled in; sensitive values as refs', async () => {
    const entry = {
      type: 'acme',
      run: 'child_process',
      drivers: ['*', 'main'],
      password: ref('r1'),
      net: { addr: 'x', password: ref('r2') },
      part: login(ref('r3')),
      extra: { any: [1, 'two'] },
    };

    expect(await show(entry, { key: 'apis.A' })).toEqual(entry);
  });

  it('[03 §4] static entry: every sensitive value is `{ $secret: static }`, nested too', async () => {
    const entry = (password: (plain: string) => Mapping | string) => ({
      type: 'acme',
      host: 'nas',
      password: password('p1'),
      net: { addr: 'x', password: password('p2') },
      list: [{ name: 'c', password: password('p3') }],
      named: { d: { name: 'd', password: password('p4') } },
      auth: { mode: 'token', token: password('p5') },
      part: { use: 'login', config: { name: 'a', password: password('p6') } },
      parts: [{ use: 'login', config: { name: 'b', password: password('p7') } }],
    });

    const shown = await show(
      entry((plain) => plain),
      { source: 'static' },
    );

    expect(shown).toEqual(entry(() => STATIC));
  });
});

describe('showEntry: what no schema describes', () => {
  it.each(['gone', 'broken'])(
    '[03 §8] `type: %s`: head shown, every body member one `hidden`, a number and a mapping too',
    async (type) => {
      const head = { type, run: 'child_process', drivers: ['main'] };
      const body = { host: '10.0.0.7', pin: 1234, on: true, tls: { key: 'k' }, list: ['a'] };

      const shown = await show({ ...head, ...body }, { key: 'apis.A' });

      expect(shown).toEqual({
        ...head,
        host: HIDDEN,
        pin: HIDDEN,
        on: HIDDEN,
        tls: HIDDEN,
        list: HIDDEN,
      });
    },
  );

  it('[03 §4] unknown `type`: a ref stays a ref', async () => {
    const shown = await show({ type: 'gone', password: ref('r1'), host: 'nas' });

    expect(shown).toEqual({ type: 'gone', password: ref('r1'), host: HIDDEN });
  });

  it.each(['gone-part', 'broken-part'])(
    '[03 §8] nested `use: %s`: only its `config` is hidden',
    async (use) => {
      const part = { use, config: { password: 'typed', unit: 1 } };
      const rest = { type: 'acme', host: 'nas', password: ref('r1') };

      const shown = await show({ ...rest, part, parts: [login(ref('r2')), part] });

      const hidden = { use, config: HIDDEN };
      expect(shown).toEqual({ ...rest, part: hidden, parts: [login(ref('r2')), hidden] });
    },
  );

  it('[03 §8] unknown field: only that field is hidden, at any depth, in a union variant too', async () => {
    const entry = (colour: Mapping | string) => ({
      type: 'acme',
      host: 'nas',
      colour,
      net: { addr: 'x', colour },
      list: [{ name: 'c', colour }],
      named: { d: { name: 'd', colour } },
      auth: { mode: 'basic', user: 'u', password: ref('r1'), colour },
      part: { use: 'login', config: { name: 'a', colour } },
    });

    expect(await show(entry('typed'))).toEqual(entry(HIDDEN));
  });

  it('[03 §4] unknown union tag: the members no variant describes are hidden', async () => {
    const shown = await show({
      type: 'acme',
      auth: { mode: 'oauth', secretKey: 'typed', ttl: 60, token: ref('r1') },
    });

    expect(shown).toEqual({
      type: 'acme',
      auth: { mode: 'oauth', secretKey: HIDDEN, ttl: HIDDEN, token: ref('r1') },
    });
  });

  it('[03 §4] unknown union tag: a plain value of a `sensitive` member is not shown', async () => {
    const shown = await show({
      type: 'acme',
      auth: { mode: 'oauth', password: 'typed-1', token: 'typed-2' },
    });

    expect(JSON.stringify(shown)).not.toMatch(/typed-/);
  });

  it('[03 §4] a value of another shape than its schema (a string for a struct) is hidden whole', async () => {
    const shown = await show({
      type: 'acme',
      host: 'nas',
      net: 'typed',
      list: { name: 'typed' },
      named: ['typed'],
      auth: 'typed',
      password: { value: 'typed' },
    });

    expect(shown).toEqual({
      type: 'acme',
      host: 'nas',
      net: HIDDEN,
      list: HIDDEN,
      named: HIDDEN,
      auth: HIDDEN,
      password: HIDDEN,
    });
  });
});

describe('showEntry: the newest revision copy', () => {
  // as `main` wrote it: the values it could not tell apart are not in here
  const entry = { type: 'gone', host: 'nas', tls: { a: 1, b: [2, 3] }, password: ref('r1') };

  it('[03 §8] an entry equal to the newest revision copy is shown as it is, key order aside', async () => {
    const revisionEntry = {
      password: ref('r1'),
      tls: { b: [2, 3], a: 1 },
      host: 'nas',
      type: 'gone',
    };

    expect(await show(entry, { revisionEntry })).toEqual(entry);
  });

  it.each<[string, Mapping | undefined]>([
    ['has no copy', undefined],
    ['has another value', { ...entry, host: 'other' }],
    ['has a member more', { ...entry, port: 1 }],
    ['has a member less', { type: 'gone', host: 'nas', password: ref('r1') }],
    ['has its array in another order', { ...entry, tls: { a: 1, b: [3, 2] } }],
  ])('[03 §4] an entry whose revision copy %s is hidden again', async (_, revisionEntry) => {
    const shown = await show(entry, revisionEntry === undefined ? {} : { revisionEntry });

    expect(shown).toEqual({ type: 'gone', host: HIDDEN, tls: HIDDEN, password: ref('r1') });
  });
});

describe('showEntry: leaks', () => {
  it('[03 §8] no shown entry holds a stored or hidden value', async () => {
    const entry = {
      type: 'acme',
      password: 'typed-1',
      colour: 'typed-2',
      part: { use: 'gone-part', config: { password: 'typed-3' } },
    };

    const fromStatic = await show(
      { type: 'acme', password: 'typed-4', part: login('typed-5') },
      { source: 'static' },
    );
    const unknown = await show({ type: 'gone', password: 'typed-6' });
    const dynamic = await show({ ...entry, password: ref('r1') });

    expect(JSON.stringify([fromStatic, unknown, dynamic])).not.toMatch(/typed-/);
  });
});
