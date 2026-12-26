import type { Value } from '@kapsle/client';
import {
  driverId,
  messageId,
  reservedTails,
  type Request,
  type Response,
  type Tail,
} from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { house, relayRig } from './testing/relay-fixtures.js';
import { events, internal, mark, send, subscribe } from './testing/subscription-fixtures.js';

const at = (id: string): string => `d1:$getCallProgress.${id}`;

const response = (req: Request, body: Value): Response => ({
  v: 1,
  id: messageId('answer'),
  re: req.id,
  ok: true,
  body,
});

const notThere: unknown = expect.objectContaining({ kind: 'unknown-address' });
const unknownAddress: unknown = expect.objectContaining({ ok: false, error: notThere });

/**
 * A driver `d1` whose `CALL`s of `front` stay in flight until the test ends them. It serves
 * `$getCallProgress.<id>` of those calls as a dispatcher does (05 §7.2).
 */
async function inFlight(maxSubscriptions?: number) {
  const home = house();
  const r = relayRig(
    { d1: home },
    [],
    maxSubscriptions === undefined ? undefined : { maxSubscriptions },
  );
  const calls = new Map<string, { progress: Value; end: () => void }>();
  const listeners = new Set<(tail: Tail, value: Value) => void>();
  const requests: Request[] = [];
  const { driver } = r.links.d1;
  const { peer } = driver;
  if (typeof peer === 'function') throw new Error('the peer of a FixtureDriver is an object');

  r.messaging.peer(driverId('d1'), {
    ...peer,
    onEmit: (listener) => {
      listeners.add(listener);
      const stop = peer.onEmit?.(listener);
      return () => {
        listeners.delete(listener);
        stop?.();
      };
    },
    onRequest: (req) => {
      requests.push(req);
      const tail = req.address.slice(req.address.indexOf(':') + 1);
      if (req.method === 'CALL' && tail === 'front') {
        return new Promise((resolve) => {
          calls.set(req.id, {
            progress: { progress: 0 },
            end: () => {
              calls.delete(req.id);
              resolve(response(req, 'done'));
            },
          });
        });
      }
      if (tail.startsWith('$getCallProgress.')) {
        const call = calls.get(tail.slice('$getCallProgress.'.length));
        if (call !== undefined) return Promise.resolve(response(req, call.progress));
        const error = { kind: 'unknown-address', detail: 'no such call' } as const;
        return Promise.resolve({ v: 1, id: req.id, re: req.id, ok: false, error });
      }
      return peer.onRequest(req);
    },
  });
  await r.settle();

  const client = await r.open();
  const start = async (id: string): Promise<string> => {
    client.send({ id, address: 'd1:front', method: 'CALL', payload: { note: 'x' } });
    await r.settle();
    const internalId = [...calls.keys()].at(-1);
    if (internalId === undefined) throw new Error('the call did not reach the driver');
    return internalId;
  };
  const report = async (internalId: string, progress: number): Promise<void> => {
    const call = calls.get(internalId);
    if (call !== undefined) call.progress = { progress };
    const tail = reservedTails.getCallProgress(messageId(internalId));
    for (const listener of listeners) listener(tail, { progress });
    await r.settle();
  };
  const end = async (internalId: string): Promise<void> => {
    calls.get(internalId)?.end();
    await r.settle();
  };
  return { r, client, requests, start, report, end };
}

describe('call progress', () => {
  it('[33 §13] GET $getCallProgress.<client id> reads the call in flight, 0 before a report', async () => {
    const { r, client, requests, start, report } = await inFlight();
    const internalId = await start('call-1');
    expect(internalId).not.toBe('call-1');

    await expect(send(r, client, 'GET', at('call-1'))).resolves.toMatchObject({
      ok: true,
      body: { progress: 0 },
    });
    await report(internalId, 0.5);
    await expect(send(r, client, 'GET', at('call-1'))).resolves.toMatchObject({
      ok: true,
      body: { progress: 0.5 },
    });
    expect(requests.map((req) => req.address)).not.toContain(at('call-1'));
  });

  it("[33 §5] SUBSCRIBE: reports arrive under the client's address, not the internal id", async () => {
    const { r, client, start, report } = await inFlight();
    const internalId = await start('call-1');

    await subscribe(r, client, at('call-1'));
    const from = mark(client);
    await report(internalId, 0.5);

    expect(events(client, from)).toMatchObject([
      { address: at('call-1'), value: { progress: 0.5 } },
    ]);
    expect(events(client, from)).toHaveLength(1);
    expect(JSON.stringify(client.received)).not.toContain(internalId);
  });

  it('[33 §13] a call of another session, an unknown or a finished one is unknown-address', async () => {
    const { r, client, start, end } = await inFlight();
    const other = await r.open();
    const internalId = await start('call-1');
    await expect(send(r, client, 'GET', at('call-1'))).resolves.toMatchObject({ ok: true });

    for (const method of ['GET', 'SUBSCRIBE'] as const) {
      await expect(send(r, other, method, at('call-1'))).resolves.toEqual(unknownAddress);
      await expect(send(r, other, method, at(internalId))).resolves.toEqual(unknownAddress);
      await expect(send(r, client, method, at('nothing'))).resolves.toEqual(unknownAddress);
    }
    await end(internalId);
    for (const method of ['GET', 'SUBSCRIBE'] as const) {
      await expect(send(r, client, method, at('call-1'))).resolves.toEqual(unknownAddress);
    }
  });

  it('[05 §7.2] the response ends the progress subscription, so does the end of the session', async () => {
    const { r, client, start, report, end } = await inFlight(1);
    const first = await start('call-1');
    await subscribe(r, client, at('call-1'));
    expect(internal(r.messaging)).toEqual([at(first)]);

    await end(first);
    expect(internal(r.messaging)).toEqual([]);
    const from = mark(client);
    await report(first, 0.9);
    expect(events(client, from)).toEqual([]);

    // the one slot is free again
    const second = await start('call-2');
    await subscribe(r, client, at('call-2'));
    client.close();
    await r.settle();

    expect(internal(r.messaging)).toEqual([]);
    await end(second);
  });
});
