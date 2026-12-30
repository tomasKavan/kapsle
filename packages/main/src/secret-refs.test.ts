import type { Value } from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { checkInstances } from './check-instances.js';
import { mergeConfig } from './merge-config.js';
import type { Secrets } from './secrets.js';
import { accepted, causes } from './testing/config-fixtures.js';
import { ref, secretRegistry, STATIC } from './testing/secret-fixtures.js';

/** The check of the dynamic entries of `content`. */
async function check(content: Value, secrets?: Secrets) {
  const config = accepted(mergeConfig({ staticContent: {}, dynamic: { state: 'read', content } }));
  const log = new FakeLogger();
  const result = await checkInstances({
    config,
    registry: secretRegistry(),
    log,
    ...(secrets === undefined ? {} : { secrets }),
  });
  if (!result.ok) throw new Error(`rejected: ${JSON.stringify(result.issues)}`);
  return { config, result, log };
}

const driverA = (body: Readonly<Record<string, Value>>) => ({
  drivers: { A: { type: 'acme', ...body } },
});

const ofA = (value: string) => ({ owner: 'drivers.A', value }) as const;

const missing = (...path: (string | number)[]) => ({ path, code: 'sensitive-missing' });

describe('checkInstances: secret refs', () => {
  it('[03 §4] a ref of its own entry gets the stored value for the check, and in `Config`', async () => {
    const { result } = await check(
      {
        drivers: { A: { type: 'acme', password: ref('r1'), key: ref('r2') } },
        apis: { A: { type: 'acme', password: ref('r3') } },
      },
      { r1: ofA('n3w-pa55'), r2: ofA('AQL/'), r3: { owner: 'apis.A', value: 'api-pa55' } },
    );

    expect(result.issues).toEqual([]);
    expect(result.drivers['A']?.config).toMatchObject({
      password: 'n3w-pa55',
      key: new Uint8Array([1, 2, 255]),
    });
    expect(result.apis['A']?.config).toMatchObject({ password: 'api-pa55' });
  });

  it('[03 §4] the merged entry still holds the ref after the check', async () => {
    const { config, result } = await check(
      driverA({ password: ref('r1'), net: { addr: 'x', password: ref('r2') } }),
      { r1: ofA('one'), r2: ofA('two') },
    );

    expect(result.drivers['A']?.body).toMatchObject({ password: 'one' });
    expect(config.drivers['A']?.body).toEqual({
      password: ref('r1'),
      net: { addr: 'x', password: ref('r2') },
    });
  });

  it('[02 §7] the body that crosses to the instance holds the stored value', async () => {
    const { result } = await check(driverA({ host: 'nas', password: ref('r1') }), {
      r1: ofA('n3w-pa55'),
    });

    expect(result.drivers['A']?.body).toEqual({ host: 'nas', password: 'n3w-pa55' });
  });

  it('[03 §4] a ref inside a nested plugin, and in an array item, is resolved', async () => {
    const { result } = await check(
      driverA({
        part: { use: 'login', config: { name: 'a', password: ref('r1') } },
        parts: [{ use: 'login', config: { name: 'b', password: ref('r2') } }],
        list: [{ name: 'c', password: ref('r3') }],
        named: { d: { name: 'd', password: ref('r4') } },
        auth: { mode: 'token', token: ref('r5') },
      }),
      { r1: ofA('1'), r2: ofA('2'), r3: ofA('3'), r4: ofA('4'), r5: ofA('5') },
    );

    expect(result.issues).toEqual([]);
    expect(result.drivers['A']?.body).toEqual({
      part: { use: 'login', config: { name: 'a', password: '1' } },
      parts: [{ use: 'login', config: { name: 'b', password: '2' } }],
      list: [{ name: 'c', password: '3' }],
      named: { d: { name: 'd', password: '4' } },
      auth: { mode: 'token', token: '5' },
    });
  });

  it.each([
    ['another driver', 'drivers.B'],
    ['the api with the same id', 'apis.A'],
  ] as const)('[03 §8] a ref of %s is `sensitive-missing`', async (_, owner) => {
    const { result } = await check(driverA({ password: ref('r1') }), {
      r1: { owner, value: 'n3w-pa55' },
    });

    expect(causes(result.issues)).toEqual([missing('drivers', 'A', 'password')]);
    expect(result.drivers['A']).toBeUndefined();
  });

  it.each([
    ['an unknown ref', ref('nope'), {}],
    ['a ref with no secrets given', ref('r1'), undefined],
    ['`{ $secret: static }` in a dynamic entry', STATIC, {}],
    ['a ref that names a property of every object', ref('toString'), {}],
  ])('[03 §4] %s is `sensitive-missing`', async (_, password, secrets) => {
    const { result } = await check(
      driverA({ part: { use: 'login', config: { name: 'a', password } } }),
      secrets,
    );

    expect(causes(result.issues)).toEqual([missing('drivers', 'A', 'part', 'config', 'password')]);
  });

  it('[03 §4] a `$secret` mapping in a member that is not sensitive is `type`, never replaced', async () => {
    const secrets = { r1: ofA('n3w-pa55') };

    const bad = await check(driverA({ host: ref('r1') }), secrets);
    expect(causes(bad.result.issues)).toEqual([{ path: ['drivers', 'A', 'host'], code: 'type' }]);
    expect(JSON.stringify(bad.result.issues)).not.toContain('n3w-pa55');

    const json = await check(driverA({ extra: ref('r1'), password: ref('r1') }), secrets);
    expect(json.result.issues).toEqual([]);
    expect(json.result.drivers['A']?.body).toEqual({ extra: ref('r1'), password: 'n3w-pa55' });
  });

  it('[02 §7] a dynamic entry with such a ref is left out, the others are accepted', async () => {
    const { result } = await check(
      {
        drivers: {
          A: { type: 'acme', password: ref('nope') },
          B: { type: 'acme', password: ref('r1') },
          C: { type: 'acme', key: ref('nope') },
        },
      },
      { r1: { owner: 'drivers.B', value: 'n3w-pa55' } },
    );

    expect(Object.keys(result.drivers).sort()).toEqual(['B', 'kv']);
    expect(result.leftOutDrivers).toEqual(['A', 'C']);
    expect(causes(result.issues)).toEqual([
      missing('drivers', 'A', 'password'),
      missing('drivers', 'C', 'key'),
    ]);
  });

  it('[03 §4] limits apply to the stored value; the issue does not quote it', async () => {
    const value = 'far-too-long-a-password';

    const { result } = await check(driverA({ password: ref('r1') }), { r1: ofA(value) });

    expect(causes(result.issues)).toEqual([
      { path: ['drivers', 'A', 'password'], code: 'max-length' },
    ]);
    expect(JSON.stringify(result.issues)).not.toContain(value);
  });

  it('[03 §8] no issue holds a stored or hidden value', async () => {
    const { result } = await check(
      {
        drivers: {
          A: { type: 'acme', password: ref('r1'), port: 'x' },
          B: { type: 'acme', password: ref('r1') },
          C: { type: 'gone', password: 'typed-by-hand' },
          D: { type: 'acme', colour: 'typed-by-hand' },
          E: { type: 'acme', password: ref('r2') },
        },
      },
      { r1: ofA('n3w-pa55'), r2: { owner: 'drivers.E', value: 'n3w-pa55-too-long' } },
    );

    // only the stored value is too long, so this issue is about it
    expect(causes(result.issues)).toContainEqual({
      path: ['drivers', 'E', 'password'],
      code: 'max-length',
    });
    expect(JSON.stringify(result.issues)).not.toMatch(/n3w-pa55|typed-by-hand/);
  });

  it('[03 §8] no log line holds a stored or hidden value', async () => {
    const extra = { resource: 'typed-by-hand' };
    const { result, log } = await check(
      {
        drivers: {
          A: { type: 'acme', password: ref('r1'), extra },
          B: { type: 'gone', password: 'typed-by-hand' },
        },
      },
      { r1: ofA('n3w-pa55') },
    );

    expect(result.drivers['A']?.body).toMatchObject({ password: 'n3w-pa55' });
    expect(JSON.stringify(log.entries)).not.toMatch(/n3w-pa55|typed-by-hand/);
  });
});
