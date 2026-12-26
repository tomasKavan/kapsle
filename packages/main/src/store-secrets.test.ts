import type { InstanceKey } from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { checkInstances } from './check-instances.js';
import type { Mapping } from './mapping.js';
import { mergeConfig } from './merge-config.js';
import { showEntry } from './show-entry.js';
import { storeSecrets } from './store-secrets.js';
import { accepted, causes } from './testing/config-fixtures.js';
import { at, ref, refIn, secretRegistry } from './testing/secret-fixtures.js';

const store = (entry: Mapping, key: InstanceKey = 'drivers.A') =>
  storeSecrets({ key, entry, registry: secretRegistry() });

describe('storeSecrets: a changeset', () => {
  it('[03 §8] a ref keeps the value; no new secret', async () => {
    const entry = {
      type: 'acme',
      password: ref('r1'),
      part: { use: 'login', config: { name: 'a', password: ref('r2') } },
    };

    expect(await store(entry)).toEqual({ entry, secrets: {} });
  });

  it.each(['drivers.A', 'apis.mqtt'] as const)(
    '[03 §8] a plain value of `%s` gets a new ref, owner = the entry key',
    async (key) => {
      const head = { type: 'acme', run: 'child_process', host: 'nas' };

      const stored = await store({ ...head, password: 'n3w-pa55' }, key);

      const name = refIn(stored.entry['password']);
      expect(stored.entry).toEqual({ ...head, password: ref(name) });
      expect(stored.secrets).toEqual({ [name]: { owner: key, value: 'n3w-pa55' } });
    },
  );

  it('[03 §4] two plain values, equal ones too, get two refs; a ref is never `static` or `hidden`', async () => {
    const entry = { type: 'acme', password: 'same', net: { addr: 'x', password: 'same' } };

    const first = await store(entry);
    const second = await store(entry);

    const names = [first, second].flatMap((stored) => [
      refIn(stored.entry['password']),
      refIn(at(stored.entry, 'net', 'password')),
    ]);
    expect(new Set(names).size).toBe(4);
    expect(Object.keys(first.secrets).sort()).toEqual(names.slice(0, 2).sort());
  });

  it('[03 §4] plain values in a nested plugin and in an array item get refs', async () => {
    const stored = await store({
      type: 'acme',
      part: { use: 'login', config: { name: 'a', password: 'p1' } },
      parts: [{ use: 'login', config: { name: 'b', password: 'p2' } }],
      list: [{ name: 'c', password: 'p3' }],
      named: { d: { name: 'd', password: 'p4' } },
      auth: { mode: 'token', token: 'p5' },
    });

    const names = [
      refIn(at(stored.entry, 'part', 'config', 'password')),
      refIn(at(stored.entry, 'parts', 0, 'config', 'password')),
      refIn(at(stored.entry, 'list', 0, 'password')),
      refIn(at(stored.entry, 'named', 'd', 'password')),
      refIn(at(stored.entry, 'auth', 'token')),
    ];
    expect(names.map((name) => stored.secrets[name]?.value)).toEqual([
      'p1',
      'p2',
      'p3',
      'p4',
      'p5',
    ]);
    expect(Object.keys(stored.secrets)).toHaveLength(5);
    expect(JSON.stringify(stored.entry)).not.toMatch(/"p[1-5]"/);
  });

  it('[03 §8] a left-out optional member is removed', async () => {
    const stored = await store({ type: 'acme', host: 'nas' });

    expect(stored).toEqual({ entry: { type: 'acme', host: 'nas' }, secrets: {} });
    expect(stored.entry).not.toHaveProperty('password');
  });

  it('[03 §4] a left-out required member is an issue', async () => {
    const { entry, secrets } = await store({ type: 'acme.lock' });
    const config = accepted(
      mergeConfig({
        staticContent: {},
        dynamic: { state: 'read', content: { drivers: { A: entry } } },
      }),
    );

    const result = await checkInstances({
      config,
      registry: secretRegistry(),
      log: new FakeLogger(),
      secrets,
    });

    expect(causes(result.issues)).toEqual([
      { path: ['drivers', 'A', 'password'], code: 'required' },
    ]);
  });

  it('[03 §4] what no schema describes is not moved', async () => {
    const entries: Mapping[] = [
      { type: 'gone', password: 'typed' },
      { type: 'broken', password: 'typed' },
      { type: 'acme', colour: 'typed', part: { use: 'gone-part', config: { password: 'x' } } },
    ];

    for (const entry of entries) {
      expect(await store(entry)).toEqual({ entry, secrets: {} });
    }
  });

  it('[03 §8] once the plugin is back, a hand-typed password gets a ref and the shown form holds it', async () => {
    const typed = { type: 'acme', host: '10.0.0.7', password: 'n3w-pa55' };

    const stored = await store(typed);
    const shown = await showEntry({
      key: 'drivers.A',
      source: 'dynamic',
      entry: stored.entry,
      registry: secretRegistry(),
    });

    const name = refIn(shown['password']);
    expect(shown).toEqual({ ...typed, password: ref(name) });
    expect(stored.secrets[name]).toEqual({ owner: 'drivers.A', value: 'n3w-pa55' });
  });
});
