import type { InstanceKey } from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { checkInstances } from './check-instances.js';
import type { Mapping } from './mapping.js';
import { mergeConfig } from './merge-config.js';
import { restoreHidden } from './restore-hidden.js';
import { showEntry } from './show-entry.js';
import { accepted, causes } from './testing/config-fixtures.js';
import { HIDDEN, ref, secretRegistry } from './testing/secret-fixtures.js';

const restore = (entry: Mapping, current?: Mapping, key: InstanceKey = 'drivers.A') =>
  restoreHidden({
    key,
    entry,
    ...(current === undefined ? {} : { current }),
    registry: secretRegistry(),
  });

const show = (entry: Mapping) =>
  showEntry({ key: 'drivers.A', source: 'dynamic', entry, registry: secretRegistry() });

const missing = (...path: (string | number)[]) => ({
  path: ['drivers', 'A', ...path],
  code: 'sensitive-missing',
});

const part = (use: string, config: Mapping) => ({ use, config });

describe('restoreHidden: the value the file has', () => {
  it("[03 §8] same place, entry and `type`: the file's value is put back, before the check", async () => {
    // typed by hand while the field was unknown, so it is hidden and must be checked as it is
    const current = { type: 'acme', host: 'nas', colour: 'typed', net: { addr: 'x', pin: 7 } };
    const sent = { type: 'acme', host: 'nas', colour: HIDDEN, net: { addr: 'y', pin: HIDDEN } };

    const restored = await restore(sent, current);

    expect(restored).toEqual({ entry: { ...current, net: { addr: 'y', pin: 7 } }, issues: [] });
    const result = await checkInstances({
      config: accepted(
        mergeConfig({
          staticContent: {},
          dynamic: { state: 'read', content: { drivers: { A: restored.entry } } },
        }),
      ),
      registry: secretRegistry(),
      log: new FakeLogger(),
    });
    expect(causes(result.issues)).toEqual([
      { path: ['drivers', 'A', 'colour'], code: 'unknown-field' },
      { path: ['drivers', 'A', 'net', 'pin'], code: 'unknown-field' },
    ]);
  });

  it.each<[string, Mapping]>([
    ['an unknown type', { type: 'gone', host: 'nas', pin: 1234, tls: { key: 'k' } }],
    ['a missing nested plugin', { type: 'acme', part: part('gone-part', { pin: 1 }) }],
    [
      'unknown fields',
      {
        type: 'acme',
        list: [{ name: 'c', colour: 'red' }],
        named: { d: { name: 'd', colour: 'red' } },
        auth: { mode: 'basic', user: 'u', colour: 'red' },
      },
    ],
  ])('[03 §8] an apply of another entry leaves %s as it was', async (_, current) => {
    const sent = await show(current);
    expect(sent).not.toEqual(current);

    expect(await restore(sent, current)).toEqual({ entry: current, issues: [] });
  });

  it("[03 §4] a hidden nested `config` with the same `use` takes the file's value", async () => {
    const current = {
      type: 'acme',
      part: part('gone-part', { password: 'typed' }),
      parts: [part('gone-part', { pin: 2 })],
    };
    const sent = {
      type: 'acme',
      part: part('gone-part', HIDDEN),
      parts: [part('gone-part', HIDDEN)],
    };

    expect(await restore(sent, current)).toEqual({ entry: current, issues: [] });
  });

  it("[03 §3.3] a candidate from a revision with `hidden` takes the current file's value", async () => {
    // the revision is older: its host differs, and it never held the password
    const revision = { type: 'gone', host: 'old', password: HIDDEN };
    const current = { type: 'gone', host: 'new', password: 'changed-since' };

    expect(await restore(revision, current)).toEqual({
      entry: { type: 'gone', host: 'old', password: 'changed-since' },
      issues: [],
    });
  });
});

describe('restoreHidden: no value in the file', () => {
  it('[03 §8] under another entry it is `sensitive-missing`', async () => {
    // `B` has its own value at `pin`, but none at `password`
    const current = { type: 'gone', pin: 'of-b' };

    const { issues } = await restore({ type: 'gone', password: HIDDEN }, current, 'drivers.B');

    expect(causes(issues)).toEqual([
      { path: ['drivers', 'B', 'password'], code: 'sensitive-missing' },
    ]);
  });

  it('[03 §8] with another `type` it is `sensitive-missing`', async () => {
    const current = { type: 'gone', host: 'nas', password: 'typed' };

    const { entry, issues } = await restore(
      { type: 'gone-too', host: HIDDEN, password: HIDDEN },
      current,
    );

    expect(causes(issues)).toEqual([missing('host'), missing('password')]);
    expect(JSON.stringify([entry, issues])).not.toMatch(/nas|typed/);
  });

  it('[03 §4] a nested config with another `use` is `sensitive-missing`', async () => {
    const current = { type: 'acme', part: part('gone-part', { password: 'typed' }) };

    const { entry, issues } = await restore(
      { type: 'acme', part: part('other-part', HIDDEN) },
      current,
    );

    expect(causes(issues)).toEqual([missing('part', 'config')]);
    expect(JSON.stringify([entry, issues])).not.toContain('typed');
  });

  it.each<[string, Mapping, Mapping | undefined, (string | number)[]]>([
    ['a new entry', { type: 'gone', password: HIDDEN }, undefined, ['password']],
    ['a member the file has not', { type: 'gone', pin: HIDDEN }, { type: 'gone' }, ['pin']],
    [
      'a value moved to another place',
      { type: 'acme', net: { addr: 'x', colour: HIDDEN } },
      { type: 'acme', colour: 'typed', net: { addr: 'x' } },
      ['net', 'colour'],
    ],
    [
      'an array item the file has not',
      { type: 'acme', list: [{ name: 'c' }, { name: 'd', colour: HIDDEN }] },
      { type: 'acme', list: [{ name: 'c', colour: 'typed' }] },
      ['list', 1, 'colour'],
    ],
  ])('[03 §8] %s is `sensitive-missing`', async (_, sent, current, path) => {
    const { issues } = await restore(sent, current);

    expect(causes(issues)).toEqual([missing(...path)]);
  });

  it('[03 §8] no issue holds a stored or hidden value', async () => {
    const current = { type: 'gone', host: 'typed-1', password: ref('r1') };

    const { issues } = await restore(
      { type: 'gone', host: HIDDEN, password: ref('r1'), pin: HIDDEN, user: 'typed-2' },
      current,
    );

    expect(issues).not.toEqual([]);
    expect(JSON.stringify(issues)).not.toMatch(/typed-/);
  });
});
