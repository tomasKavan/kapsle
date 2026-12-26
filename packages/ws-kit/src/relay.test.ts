import type { Value } from '@kapsle/client';
import { deadlineFrom, millis, type Request } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { house, relayRig, responses, responseTo } from './testing/relay-fixtures.js';
import { first, sessionRecorder } from './testing/session-host-fixtures.js';

/** A request a client made, not one of the api's own reads. */
const fromClient = (req: Request): boolean => req.origin.client !== undefined;

describe('relay', () => {
  it('[33 §13] timeoutMs above maxTimeoutMs is clamped, absent it is defaultTimeoutMs', async () => {
    const r = relayRig({ d1: house() }, [], { defaultTimeoutMs: 1_000, maxTimeoutMs: 3_000 });
    const client = await r.open();
    await r.advance(500);

    for (const [method, address, payload] of [
      ['GET', 'd1:r1', undefined],
      ['SET', 'd1:r1', { on: true }],
      ['CALL', 'd1:front', { note: 'x' }],
    ] as const) {
      for (const [timeoutMs, expected] of [
        [undefined, 1_000],
        [2_000, 2_000],
        [60_000, 3_000],
      ] as const) {
        const before = r.links.d1.requests.length;

        await r.ask(client, {
          address,
          method,
          ...(payload === undefined ? {} : { payload }),
          ...(timeoutMs === undefined ? {} : { timeoutMs }),
        });

        const [relayed] = r.links.d1.requests.slice(before);
        expect(relayed?.deadline).toBe(deadlineFrom(r.clock, millis(expected)));
      }
    }
  });

  it("[33 §5] GET, SET and CALL reach the driver and are answered with the client's id", async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const client = await r.open();
    home.devices.front.callResult('@', { ok: true, result: 'opened' });

    await expect(r.ask(client, { id: 'g', address: 'd1:r1' })).resolves.toEqual({
      re: 'g',
      ok: true,
      body: { on: false },
    });
    await expect(
      r.ask(client, { id: 's', address: 'd1:r1', method: 'SET', payload: { on: true } }),
    ).resolves.toEqual({ re: 's', ok: true, body: { on: true } });
    await expect(
      r.ask(client, { id: 'c', address: 'd1:front', method: 'CALL', payload: { note: 'x' } }),
    ).resolves.toEqual({ re: 'c', ok: true, body: 'opened' });

    expect(home.devices.r1.sets).toEqual([{ field: '@', value: { on: true } }]);
    expect(home.devices.front.calls).toEqual([{ field: '@', payload: { note: 'x' } }]);
  });

  it('[33 §5] the same client id in two sessions does not mix responses', async () => {
    const r = relayRig({ d1: house() });
    const a = await r.open();
    const b = await r.open();
    const release = r.links.d1.hold('r1');

    a.send({ id: '1', address: 'd1:r1', method: 'GET' });
    b.send({ id: '1', address: 'd1:r1.level', method: 'GET' });
    await r.settle();

    expect(responses(a, '1')).toEqual([]);
    expect(responseTo(b, '1')).toEqual({ re: '1', ok: true, body: 7 });

    release();
    await r.settle();

    expect(responseTo(a, '1')).toEqual({ re: '1', ok: true, body: { on: false } });
    expect(responses(b, '1')).toHaveLength(1);
  });

  it('[33 §3] responses come in any order', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();
    const release = r.links.d1.hold('r1');

    client.send({ id: 'slow', address: 'd1:r1', method: 'GET' });
    client.send({ id: 'fast', address: 'd1:r1.level', method: 'GET' });
    await r.settle();
    release();
    await r.settle();

    const order = client.received.flatMap((frame) =>
      typeof frame === 'object' && frame !== null && 're' in frame ? [frame['re']] : [],
    );
    expect(order).toEqual(['fast', 'slow']);
  });

  it('[33 §5] the options of GET and SET are relayed as they are', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();

    for (const [method, payload] of [
      ['GET', undefined],
      ['SET', { on: true }],
    ] as const) {
      const res = await r.ask(client, {
        address: 'd1:r1',
        method,
        ...(payload === undefined ? {} : { payload }),
        options: { returnFields: ['level'] },
      });

      expect(res).toMatchObject({ ok: true, body: { level: 7 } });
      expect(r.links.d1.reached('r1').at(-1)?.options).toEqual({ returnFields: ['level'] });
    }

    const since: Value = { epoch: 'another', n: 3 };
    await r.ask(client, { address: 'd1:$introspect', options: { since } });

    const read = r.links.d1.reached('$introspect').filter(fromClient);
    expect(read.map((req) => req.options)).toEqual([{ since }]);
  });

  it('[33 §13] a CALL, also $refs, with a key in options is bad-payload and never relayed', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();
    const calls: readonly (readonly [string, Value])[] = [
      ['d1:front', { note: 'x' }],
      ['d1:$refs', { type: 'nothing' }],
    ];

    for (const [address, payload] of calls) {
      for (const options of [{ returnFields: '*' }, { since: null }, { other: 1 }]) {
        const res = await r.ask(client, { address, method: 'CALL', payload, options });

        expect(res).toMatchObject({ ok: false, error: { kind: 'bad-payload' } });
      }
    }

    expect(r.links.d1.requests.filter((req) => req.method === 'CALL')).toEqual([]);
  });

  it('[33 §13] a duplicate id is refused while in flight and free again after the response', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();
    const release = r.links.d1.hold('r1');

    client.send({ id: '1', address: 'd1:r1', method: 'GET' });
    await r.settle();
    client.send({ id: '1', address: 'd1:r1', method: 'SET', payload: { on: true } });
    await r.settle();

    expect(responseTo(client, '1')).toMatchObject({
      re: '1',
      ok: false,
      error: { kind: 'ws', code: 'duplicate-id' },
    });
    expect(r.links.d1.reached('r1')).toHaveLength(1);

    release();
    await r.settle();

    expect(responses(client, '1')[1]).toEqual({ re: '1', ok: true, body: { on: false } });

    client.send({ id: '1', address: 'd1:r1.level', method: 'GET' });
    await r.settle();

    expect(responses(client, '1')[2]).toEqual({ re: '1', ok: true, body: 7 });
  });

  it("[29 §8] a driver's error goes out as it is", async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const client = await r.open();
    home.devices.front.callResult('@', {
      ok: false,
      kind: 'unreachable',
      detail: 'bus down',
      info: { since: 5 },
    });

    await expect(
      r.ask(client, { id: 'e', address: 'd1:front', method: 'CALL', payload: { note: 'x' } }),
    ).resolves.toEqual({
      re: 'e',
      ok: false,
      error: { kind: 'unreachable', detail: 'bus down', info: { since: 5 } },
    });

    const domain = {
      kind: 'domain-error',
      domainErrorKind: 'locked',
      detail: 'switch locked out',
      info: { until: 5 },
    } as const;
    const refusing = relayRig({
      d1: {
        ...house(),
        answer: (req, at) =>
          at === 'r1'
            ? Promise.resolve({ v: 1, id: req.id, re: req.id, ok: false, error: domain })
            : undefined,
      },
    });

    await expect(
      refusing.ask(await refusing.open(), {
        id: 'd',
        address: 'd1:r1',
        method: 'SET',
        payload: { on: true },
      }),
    ).resolves.toEqual({ re: 'd', ok: false, error: domain });
  });

  it('[33 §13] origin.client is the session id on GET, SET and CALL, instanceId the api', async () => {
    const recorder = sessionRecorder();
    const r = relayRig({ d1: house() }, [recorder.extension]);
    const client = await r.open();
    const session = first(recorder.sessions).id;

    await r.ask(client, { address: 'd1:r1' });
    await r.ask(client, { address: 'd1:r1', method: 'SET', payload: { on: true } });
    await r.ask(client, { address: 'd1:front', method: 'CALL', payload: { note: 'x' } });

    const relayed = [...r.links.d1.reached('r1'), ...r.links.d1.reached('front')];
    expect(relayed.map((req) => req.method)).toEqual(['GET', 'SET', 'CALL']);
    for (const { origin } of relayed) {
      expect(origin).toMatchObject({ instanceId: 'ws', client: session });
    }
  });
});
