import type { Value, WireRequest, WireResponse } from '@kapsle/client';
import { driverId, messageId, tail } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { house, relayRig, safe, type LinkSetup } from './testing/relay-fixtures.js';

/** Matches a refused response of this `kind`. */
function refused(kind: string): unknown {
  const error: unknown = expect.objectContaining({ kind });
  return expect.objectContaining({ ok: false, error });
}

const unknownAddress = refused('unknown-address');
const notReady = refused('not-ready');

/** The `body` of a successful response. */
function body(res: WireResponse): Value {
  if (!res.ok) throw new Error(`refused: ${res.error.kind}`);
  return res.body;
}

const object = z.record(z.string(), z.json());

/** `value` as an object; throws when it is none. */
const members = (value: Value | undefined) => object.parse(value);

/** The field keys of the kind `name` in an introspection answer. */
function fieldsOf(answer: WireResponse, name: string): string[] {
  const kind = members(members(body(answer))['kinds'])[name];
  return Object.keys(members(members(kind)['fields'])).sort();
}

/** A `GET`, a `SET` and a `CALL` at `address`. */
const three = (
  address: string,
): (Pick<WireRequest, 'address' | 'method'> & { payload?: Value })[] => [
  { address, method: 'GET' },
  { address, method: 'SET', payload: { on: true } },
  { address, method: 'CALL', payload: { note: 'x' } },
];

/** A driver written by hand: its introspection `type` is not `driver-kit`. */
const handMade: LinkSetup = {
  answer: (req, at) =>
    Promise.resolve({
      v: 1,
      id: messageId('hand'),
      re: req.id,
      ok: true,
      body:
        at === '$introspect'
          ? {
              driverId: 'handmade',
              type: 'hand-made',
              form: 'full',
              generation: { epoch: 'e', n: 0 },
            }
          : true,
    }),
};

describe('gate: which drivers', () => {
  it('[33 §13] kv is unknown-address', async () => {
    const r = relayRig({ kv: house(), d1: house() });
    const client = await r.open();

    for (const request of three('kv:r1')) {
      await expect(r.ask(client, request)).resolves.toEqual(unknownAddress);
    }

    expect(r.links.kv.reached('r1')).toEqual([]);
  });

  it('[29 §6] another kv-store in drivers: is relayed', async () => {
    const r = relayRig({ kv: house(), 'kv-two': house() });
    const client = await r.open();

    await expect(r.ask(client, { address: 'kv-two:r1' })).resolves.toMatchObject({
      ok: true,
      body: { on: false },
    });
  });

  it('[33 §13] a private link is unknown-address', async () => {
    const r = relayRig({ d1: house(), auth: house() });
    r.messaging.privateLinks(driverId('auth'));
    const client = await r.open();

    for (const request of three('auth:r1')) {
      await expect(r.ask(client, request)).resolves.toEqual(unknownAddress);
    }
    await expect(r.ask(client, { address: 'auth:$introspect' })).resolves.toEqual(unknownAddress);

    expect(r.links.auth.requests.filter((req) => req.origin.client !== undefined)).toEqual([]);
    expect(r.links.auth.reached('r1')).toEqual([]);
  });

  it('[33 §13] a private link that drivers: holds too is relayed, its forbidden fields are not', async () => {
    // `main` marks a link private only when `drivers:` does not hold it (05 §4).
    const r = relayRig({ auth: house() });
    r.messaging.privateLinks();
    const client = await r.open();

    await expect(r.ask(client, { address: 'auth:r1' })).resolves.toMatchObject({
      ok: true,
      body: { on: false },
    });
    await expect(r.ask(client, { address: 'auth:r1.pin' })).resolves.toEqual(unknownAddress);

    expect(r.links.auth.reached('r1.pin')).toEqual([]);
  });

  it('[33 §5] a link that turns private, or stops being private, on a running api', async () => {
    const r = relayRig({ auth: house() });
    const client = await r.open();
    await expect(r.ask(client, { address: 'auth:r1' })).resolves.toMatchObject({ ok: true });

    r.messaging.privateLinks(driverId('auth'));
    await r.settle();

    await expect(r.ask(client, { address: 'auth:r1' })).resolves.toEqual(unknownAddress);
    expect(r.links.auth.reached('r1')).toHaveLength(1);

    r.messaging.privateLinks();
    await r.settle();

    await expect(r.ask(client, { address: 'auth:r1' })).resolves.toMatchObject({ ok: true });
  });

  it("[33 §3] an address that is neither a driver's nor the api's is unknown-address", async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();

    for (const address of ['nope:r1', 'r1', '$nothing', '$ext.nobody.thing', '']) {
      await expect(r.ask(client, { address })).resolves.toEqual(unknownAddress);
    }
    expect(client.closed).toBeNull();
  });

  it('[33 §13] a driver outside driver-kit is unknown-address', async () => {
    const r = relayRig({ handmade: handMade });
    const client = await r.open();

    for (const request of [...three('handmade:r1'), { address: 'handmade:$introspect' }]) {
      await expect(r.ask(client, request)).resolves.toEqual(unknownAddress);
    }

    expect(r.links.handmade.reached('r1')).toEqual([]);
  });

  it('[29 §11] a driver outside driver-kit is skipped and logged once, the api starts', async () => {
    const r = relayRig({ handmade: handMade, d1: house() });
    const client = await r.open();

    await r.ask(client, { address: 'handmade:r1' });
    await r.ask(client, { address: 'handmade:r1' });

    await expect(r.ask(client, { address: 'd1:r1' })).resolves.toMatchObject({ ok: true });
    const logged = r.log.entries.filter(
      ({ level, msg, fields }) =>
        level !== 'trace' &&
        level !== 'debug' &&
        JSON.stringify([msg, fields]).includes('handmade'),
    );
    expect(logged).toHaveLength(1);
  });
});

describe('gate: which fields', () => {
  it("[33 §13] a field with inClients 'forbidden' is unknown-address on GET, SET and CALL", async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const client = await r.open();

    for (const request of [...three('d1:r1.pin'), ...three('d1:r1.wipe')]) {
      await expect(r.ask(client, request)).resolves.toEqual(unknownAddress);
    }

    expect([...r.links.d1.reached('r1.pin'), ...r.links.d1.reached('r1.wipe')]).toEqual([]);
    expect([...home.devices.r1.sets, ...home.devices.r1.calls]).toEqual([]);
  });

  it('[29 §5] GET and SET before the driver has introspected are not-ready and never reach it', async () => {
    const r = relayRig({ d1: { ...house(), silentIntrospection: true } });
    const client = await r.open();

    await expect(r.ask(client, { address: 'd1:r1' })).resolves.toEqual(notReady);
    await expect(
      r.ask(client, { address: 'd1:r1', method: 'SET', payload: { on: true } }),
    ).resolves.toEqual(notReady);

    expect(r.links.d1.reached('r1')).toEqual([]);
  });

  it("[29 §5] returnFields '*' leaves a forbidden field out", async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();
    const options = { returnFields: '*' };

    const got = await r.ask(client, { address: 'd1:r1', options });
    const payload = { on: true };
    const set = await r.ask(client, { address: 'd1:r1', method: 'SET', payload, options });

    expect(body(got)).toEqual({ '@': { on: false }, level: 7 });
    expect(body(set)).toEqual({ '@': { on: true }, level: 7 });
  });

  it('[29 §5] returnFields that names a forbidden field is unknown-address, nothing is written', async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const client = await r.open();
    const options = { returnFields: ['level', 'pin'] };

    await expect(r.ask(client, { address: 'd1:r1', options })).resolves.toEqual(unknownAddress);
    await expect(
      r.ask(client, { address: 'd1:r1', method: 'SET', payload: { on: true }, options }),
    ).resolves.toEqual(unknownAddress);

    expect(home.devices.r1.sets).toEqual([]);
  });

  it('[29 §6] a driver whose link is down when the host is built is relayed once it is up', async () => {
    const r = relayRig({ d1: { ...house(), down: true } });
    const client = await r.open();
    await expect(r.ask(client, { address: 'd1:r1' })).resolves.toEqual(notReady);

    r.messaging.linkUp(driverId('d1'));
    await r.settle();

    await expect(r.ask(client, { address: 'd1:r1' })).resolves.toMatchObject({
      ok: true,
      body: { on: false },
    });
  });

  it('[29 §5] GET $introspect, full and since, leaves forbidden fields out', async () => {
    const home = house();
    let later: (() => void) | undefined;
    const r = relayRig({
      d1: {
        bind: (driver) => {
          home.bind?.(driver);
          later = () => {
            driver.bind(tail('s1'), safe, { '@': { on: false }, level: 1, pin: '0000' });
          };
        },
      },
    });
    const client = await r.open();

    const full = await r.ask(client, { address: 'd1:$introspect' });
    expect(fieldsOf(full, 'test.vault')).toEqual(['@', 'level']);

    later?.();
    await r.settle();
    const since = members(body(full))['generation'] ?? null;
    const change = await r.ask(client, { address: 'd1:$introspect', options: { since } });

    expect(members(body(change))['form']).toBe('change');
    expect(fieldsOf(change, 'test.safe')).toEqual(['@', 'level']);
  });
});

describe('gate: reserved tails', () => {
  it('[33 §13] GET $introspect, $unreachable, $health and CALL $refs are relayed', async () => {
    const r = relayRig({
      d1: {
        ...house(),
        // driver-kit binds nothing at `$health`
        answer: (req, at) =>
          at === '$health'
            ? Promise.resolve({ v: 1, id: req.id, re: req.id, ok: true, body: 'fine' })
            : undefined,
      },
    });
    const client = await r.open();

    await expect(r.ask(client, { address: 'd1:$introspect' })).resolves.toMatchObject({
      ok: true,
      body: { type: 'driver-kit', form: 'full' },
    });
    await expect(r.ask(client, { address: 'd1:$unreachable' })).resolves.toMatchObject({
      ok: true,
    });
    await expect(r.ask(client, { address: 'd1:$health' })).resolves.toMatchObject({
      ok: true,
      body: 'fine',
    });
    await r.ask(client, { address: 'd1:$refs', method: 'CALL', payload: { type: 'nothing' } });

    expect(r.links.d1.reached('$refs').map((req) => req.method)).toEqual(['CALL']);
  });

  it('[33 §13] another $ tail, or another method on a listed tail, is unknown-address', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();
    const refused = [
      ['GET', '$subscriptions'],
      ['CALL', '$subscriptions'],
      ['GET', '$nothing'],
      ['SET', '$introspect'],
      ['CALL', '$introspect'],
      ['SET', '$unreachable'],
      ['CALL', '$unreachable'],
      ['SET', '$health'],
      ['CALL', '$health'],
      ['GET', '$refs'],
      ['SET', '$refs'],
    ] as const;

    for (const [method, at] of refused) {
      const res = await r.ask(client, {
        address: `d1:${at}`,
        method,
        ...(method === 'GET' ? {} : { payload: {} }),
      });

      expect(res, `${method} ${at}`).toEqual(unknownAddress);
    }

    const relayed = r.links.d1.requests.filter((req) => req.origin.client !== undefined);
    expect(relayed).toEqual([]);
  });
});
