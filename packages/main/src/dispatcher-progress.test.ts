// Call progress (05 §7.2, §13), without a socket.
import { messageId, type MessageId, type Response, type Value } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { at, consumer, kv, ok, world } from './testing/dispatcher-fixtures.js';

function failed(kind: string): object {
  return { ok: false, error: { kind } };
}

/** A driver `kv` whose `CALL` handler stays in flight until `finish`. */
async function running() {
  const w = world();
  const driver = await w.dispatcher('kv', 'driver');
  const calls: MessageId[] = [];
  const seen: string[] = [];
  let finish = (): void => undefined;
  driver.messaging.onRequest((req) => {
    seen.push(req.address);
    calls.push(req.id);
    return new Promise<Response>((resolve) => {
      finish = () => {
        void ok(req, 'done').then(resolve);
      };
    });
  });
  return {
    w,
    driver,
    seen,
    finish: (): void => {
      finish();
    },
    /** The id the handler got, as `reportProgress` takes it. */
    callId: (): MessageId => calls[0] ?? messageId('no-call'),
  };
}

/** The progress tail of the call a consumer made with id `c1`. */
const progress = '$getCallProgress.c1';

describe('the dispatcher, call progress', () => {
  it('[05 §13] progress reads {progress: 0} before any report', async () => {
    const { w, seen } = await running();
    const api = await w.dispatcher('ws', 'api', [kv]);
    await w.settle();

    const call = api.messaging.call(at('run'));
    await w.settle();

    await expect(call.getProgress()).resolves.toMatchObject({ ok: true, body: { progress: 0 } });
    // Answered by the messaging layer, not by the handler (05 §4).
    expect(seen).toEqual(['run']);
  });

  it('[05 §13] reportProgress updates the next poll of the CallHandle', async () => {
    const { w, driver, callId, finish } = await running();
    const api = await w.dispatcher('ws', 'api', [kv]);
    await w.settle();
    const call = api.messaging.call(at('run'));
    await w.settle();

    driver.messaging.reportProgress(callId(), 0.5, 'half');

    await expect(call.getProgress()).resolves.toMatchObject({
      ok: true,
      body: { progress: 0.5, description: 'half' },
    });
    finish();
    await expect(Promise.resolve(call)).resolves.toMatchObject({ ok: true, body: 'done' });
  });

  it('[05 §13] a report is an Event to a subscriber, coalesced like any other', async () => {
    const { w, driver, seen } = await running();
    const ws = await consumer(w);
    ws.send('CALL', 'run', { id: 'c1' });
    await expect(ws.ask('SUBSCRIBE', progress)).resolves.toMatchObject({ ok: true });
    expect(ws.events().map((event) => event.value)).toEqual([{ progress: 0 }]);

    driver.messaging.reportProgress(messageId('c1'), 0.1);
    await w.settle();
    expect(ws.events().at(-1)).toMatchObject({
      address: `kv:${progress}`,
      value: { progress: 0.1 },
    });

    ws.socket.block();
    for (const value of [0.2, 0.3, 0.4]) {
      driver.messaging.reportProgress(messageId('c1'), value);
      await w.settle();
    }
    ws.socket.unblock();
    await w.settle();

    const values = ws.events().map((event) => event.value);
    expect(values.at(-1)).toEqual({ progress: 0.4 });
    expect(values).not.toContainEqual({ progress: 0.3 });
    expect(seen).toEqual(['run']);
  });

  it('[05 §7.2] progress is clamped to [0,1]', async () => {
    const { w, driver } = await running();
    const ws = await consumer(w);
    ws.send('CALL', 'run', { id: 'c1' });
    await w.settle();
    const read: Value[] = [];

    for (const value of [7, -1]) {
      driver.messaging.reportProgress(messageId('c1'), value);
      const res = await ws.ask('GET', progress);
      read.push(res?.ok === true ? res.body : null);
    }

    expect(read).toEqual([{ progress: 1 }, { progress: 0 }]);
  });

  it('[05 §13] after the Response, a poll of the CallHandle is unknown-address', async () => {
    const { w, finish } = await running();
    const api = await w.dispatcher('ws', 'api', [kv]);
    await w.settle();
    const call = api.messaging.call(at('run'));
    await w.settle();
    finish();
    await call;

    await expect(call.getProgress()).resolves.toMatchObject(failed('unknown-address'));
  });

  it('[05 §13] after the Response, GET and SUBSCRIBE of the progress are unknown-address', async () => {
    const { w, finish } = await running();
    const ws = await consumer(w);
    ws.send('CALL', 'run', { id: 'c1' });
    await w.settle();
    finish();
    await w.settle();

    await expect(ws.ask('GET', progress)).resolves.toMatchObject(failed('unknown-address'));
    await expect(ws.ask('SUBSCRIBE', progress)).resolves.toMatchObject(failed('unknown-address'));
  });

  it('[05 §13] after the Response no subscription to the progress is left', async () => {
    const { w, driver, finish } = await running();
    const ws = await consumer(w);
    ws.send('CALL', 'run', { id: 'c1' });
    await ws.ask('SUBSCRIBE', progress);
    await expect(ws.ask('GET', '$subscriptions')).resolves.toMatchObject({
      body: [`kv:${progress}`],
    });

    finish();
    await w.settle();
    const before = ws.events().length;
    driver.messaging.reportProgress(messageId('c1'), 0.9);
    await w.settle();

    expect(ws.answer('c1')).toMatchObject({ ok: true, body: 'done' });
    await expect(ws.ask('GET', '$subscriptions')).resolves.toMatchObject({ body: [] });
    expect(ws.events()).toHaveLength(before);
  });

  it('[05 §7.2] an unsubscribed progress sends no more events', async () => {
    const { w, driver } = await running();
    const ws = await consumer(w);
    ws.send('CALL', 'run', { id: 'c1' });
    await ws.ask('SUBSCRIBE', progress);

    await expect(ws.ask('UNSUBSCRIBE', progress)).resolves.toMatchObject({ ok: true });
    const before = ws.events().length;
    driver.messaging.reportProgress(messageId('c1'), 0.5);
    await w.settle();

    expect(ws.events()).toHaveLength(before);
    await expect(ws.ask('UNSUBSCRIBE', progress)).resolves.toMatchObject(failed('not-subscribed'));
  });

  it.each(['SET', 'CALL'] as const)(
    '[05 §8] %s of a progress address is unsupported-method, without reaching the handler',
    async (method) => {
      const { w, seen } = await running();
      const ws = await consumer(w);
      ws.send('CALL', 'run', { id: 'c1' });
      await w.settle();

      await expect(ws.ask(method, progress)).resolves.toMatchObject(failed('unsupported-method'));
      expect(seen).toEqual(['run']);
    },
  );
});
