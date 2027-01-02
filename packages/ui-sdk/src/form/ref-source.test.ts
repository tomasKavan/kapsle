import { ClientError, type Value } from '@kapsle/client';
import { FakeKapsleClient } from '@kapsle/client/testing';
import { driverId } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { createRefSource } from './ref-source.js';

const ROOMS = [
  { id: 'hall', label: { en: 'Hall', cs: 'Hala' }, path: 'Ground' },
  { id: 7, label: 'Attic' },
];
const ow1 = driverId('ow1');

function clientWith(answer: Value | ClientError): FakeKapsleClient {
  const client = new FakeKapsleClient();
  client.answer('ow1:$refs', 'call', answer);
  return client;
}

describe('createRefSource', () => {
  it('[09 §3.13] asks `$refs` of the driver with the type and the filter', async () => {
    const client = clientWith(ROOMS);
    const ref = { type: 'acme.room', filter: { floor: 1 } };

    expect(await createRefSource(client, ow1).choices(ref)).toEqual({ ok: true, choices: ROOMS });
    expect(client.requests).toMatchObject([{ op: 'call', address: 'ow1:$refs', payload: ref }]);
  });

  it('[09 §3.13] without a filter it sends none', async () => {
    const client = clientWith([]);

    await createRefSource(client, ow1).choices({ type: 'acme.room' });

    expect(client.requests[0]?.payload).toStrictEqual({ type: 'acme.room' });
  });

  it('[09 §3.13] asks once for the same type and filter', async () => {
    const client = clientWith(ROOMS);
    const source = createRefSource(client, ow1);

    // two at once, and one after the answer
    const both = await Promise.all([
      source.choices({ type: 'acme.room', filter: { floor: 1, wing: 'a' } }),
      source.choices({ type: 'acme.room', filter: { wing: 'a', floor: 1 } }),
    ]);
    const later = await source.choices({ type: 'acme.room', filter: { floor: 1, wing: 'a' } });

    for (const answer of [...both, later]) expect(answer).toEqual({ ok: true, choices: ROOMS });
    expect(client.requests).toHaveLength(1);
  });

  it('[09 §3.13] asks again for another type or another filter', async () => {
    const client = clientWith(ROOMS);
    const source = createRefSource(client, ow1);

    await source.choices({ type: 'acme.room' });
    await source.choices({ type: 'acme.room', filter: { floor: 1 } });
    await source.choices({ type: 'acme.room', filter: { floor: 2 } });
    await source.choices({ type: 'acme.lamp' });

    expect(client.requests).toHaveLength(4);
  });

  it('[09 §3.13] a refused call is an answer with its reason, not an exception', async () => {
    const client = clientWith(new ClientError({ kind: 'bad-payload', detail: 'unknown type' }));

    const answer = await createRefSource(client, ow1).choices({ type: 'acme.room' });

    if (answer.ok) throw new Error('the call was refused');
    expect(answer.reason).toBeTruthy();
  });

  it('[09 §3.13] a lost connection is an answer too', async () => {
    const client = clientWith(ROOMS);
    client.drop();

    const answer = await createRefSource(client, ow1).choices({ type: 'acme.room' });

    expect(answer.ok).toBe(false);
  });

  const wrong: readonly (readonly [Value])[] = [
    ['rooms'],
    [null],
    [[{ name: 'Hall' }]],
    [[{ id: true, label: 'Hall' }]],
  ];
  it.each(wrong)(
    '[09 §3.13] an answer that is no list of choices is a failure: %j',
    async (answer) => {
      const source = createRefSource(clientWith(answer), ow1);

      expect((await source.choices({ type: 'acme.room' })).ok).toBe(false);
    },
  );

  it('[09 §3.13] without a driver nothing is asked, and the answer is a failure', async () => {
    const client = clientWith(ROOMS);

    const answer = await createRefSource(client, undefined).choices({ type: 'acme.room' });

    expect(answer.ok).toBe(false);
    expect(client.requests).toEqual([]);
  });
});
