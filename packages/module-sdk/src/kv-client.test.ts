import type { Value } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { driverId } from './driver-id.js';
import type { Request, Response, ResponseError } from './envelope.js';
import { kvClient, type KvClient } from './kv-client.js';
import type { KvOp } from './kv-op.js';
import { messageId } from './message-id.js';
import { FakeClock } from './testing/fake-clock.js';
import { FakeMessaging } from './testing/fake-messaging.js';

const kv = driverId('kv');
const archive = driverId('archive');

type Answer = { readonly body: Value } | { readonly error: ResponseError };

/** A peer that answers every request the same way. */
function scripted(answer: Answer): (req: Request) => Promise<Response> {
  return (req) => {
    const head = { v: 1, id: messageId(`re-${req.id}`), re: req.id } as const;
    return Promise.resolve(
      'error' in answer
        ? { ...head, ok: false, error: answer.error }
        : { ...head, ok: true, body: answer.body },
    );
  };
}

function setup(answer: Answer = { body: true }): { messaging: FakeMessaging; client: KvClient } {
  const messaging = new FakeMessaging(new FakeClock());
  messaging.peer(kv, scripted(answer));
  return { messaging, client: kvClient(messaging) };
}

/** What was asked, without what the messaging layer adds. */
function sent(messaging: FakeMessaging): object[] {
  return messaging.calls.map(({ address, method, payload }) => ({ address, method, payload }));
}

const batch: readonly KvOp[] = [
  { op: 'set', key: 'a', value: 1 },
  { op: 'delete', key: 'b' },
];

const methods: readonly {
  name: string;
  run: (client: KvClient) => Promise<unknown>;
  args: Value | undefined;
  /** A valid result of the method (10 §3). */
  answer: Value;
}[] = [
  { name: 'get', run: (client) => client.get('a.b:c'), args: { key: 'a.b:c' }, answer: 1 },
  { name: 'has', run: (client) => client.has('a'), args: { key: 'a' }, answer: true },
  {
    name: 'set',
    run: (client) => client.set('a', [1, 2]),
    args: { key: 'a', value: [1, 2] },
    answer: [1, 2],
  },
  { name: 'delete', run: (client) => client.delete('a'), args: { key: 'a' }, answer: true },
  { name: 'list', run: (client) => client.list(), args: undefined, answer: ['a'] },
  {
    name: 'batch',
    run: (client) => client.batch(batch),
    args: {
      ops: [
        { op: 'set', key: 'a', value: 1 },
        { op: 'delete', key: 'b' },
      ],
    },
    answer: true,
  },
];

describe('[10 §4] kvClient', () => {
  it.each(methods)('[10 §4] $name is one CALL to kv:$name', async ({ name, run, args, answer }) => {
    const { messaging, client } = setup({ body: answer });

    await run(client);

    expect(sent(messaging)).toEqual([{ address: `kv:${name}`, method: 'CALL', payload: args }]);
  });

  it.each(methods)('[10 §4] $name goes to a given driver', async ({ name, run, answer }) => {
    const messaging = new FakeMessaging(new FakeClock());
    messaging.peer(archive, scripted({ body: answer }));

    await run(kvClient(messaging, archive));

    expect(messaging.calls.map((call) => call.address)).toEqual([`archive:${name}`]);
  });

  it('[10 §4] get resolves the stored value, a falsy one too', async () => {
    for (const body of ['text', 0, false, null, ['DI.01'], { a: 1 }] satisfies Value[]) {
      const { client } = setup({ body });

      await expect(client.get('a')).resolves.toEqual(body);
    }
  });

  it('[10 §4] has resolves the answer', async () => {
    for (const body of [true, false]) {
      const { client } = setup({ body });

      await expect(client.has('a')).resolves.toBe(body);
    }
  });

  it('[10 §4] list resolves the keys', async () => {
    const { client } = setup({ body: ['a', 'b'] });

    await expect(client.list()).resolves.toEqual(['a', 'b']);
  });

  it('[10 §4] set, delete and batch resolve nothing', async () => {
    const { client } = setup({ body: true });

    await expect(client.set('a', true)).resolves.toBeUndefined();
    await expect(client.delete('a')).resolves.toBeUndefined();
    await expect(client.batch(batch)).resolves.toBeUndefined();
  });
});

describe('[10 §12] kvClient', () => {
  it('[10 §12] the default target is kv', async () => {
    const { messaging, client } = setup();
    messaging.peer(archive, scripted({ body: false }));

    await client.has('a');

    expect(messaging.calls.map((call) => call.address)).toEqual(['kv:has']);
  });

  it('[10 §12] get of a missing key resolves undefined', async () => {
    const { client } = setup({
      error: { kind: 'domain-error', domainErrorKind: 'key-not-found', detail: 'no such key' },
    });

    await expect(client.get('a')).resolves.toBeUndefined();
  });

  it.each(methods)('[10 §12] $name rejects with any other ResponseError', async ({ run }) => {
    const errors: readonly ResponseError[] = [
      { kind: 'internal-error', detail: 'disk full' },
      { kind: 'bad-payload', detail: 'value too big' },
      { kind: 'domain-error', domainErrorKind: 'other', detail: 'something else' },
    ];

    for (const error of errors) {
      const { client } = setup({ error });

      await expect(run(client)).rejects.toEqual(error);
    }
  });

  it.each(methods)(
    '[10 §12] $name rejects with the error of the messaging layer',
    async ({ run }) => {
      const { messaging, client } = setup();
      messaging.linkDown(kv);

      await expect(run(client)).rejects.toMatchObject({ kind: 'link-down' });
    },
  );

  it('[10 §12] sensitive of set is in the request', async () => {
    const { messaging, client } = setup();

    await client.set('tls.key', 'pem', { sensitive: true });
    await client.set('tls.crt', 'pem', { sensitive: false });

    expect(messaging.calls.map((call) => call.payload)).toEqual([
      { key: 'tls.key', value: 'pem', sensitive: true },
      { key: 'tls.crt', value: 'pem', sensitive: false },
    ]);
  });

  it('[10 §12] sensitive of a batch op is in the request', async () => {
    const { messaging, client } = setup();
    const ops: readonly KvOp[] = [
      { op: 'set', key: 'tls.key', value: 'pem', sensitive: true },
      { op: 'set', key: 'name', value: 'node' },
    ];

    await client.batch(ops);

    expect(messaging.calls.map((call) => call.payload)).toEqual([{ ops }]);
  });
});
