import { apiId, millis } from '@kapsle/module-sdk';
import { FakeClock, FakeLogger, FakeMessaging } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import { createWsListener } from './create-ws-listener.js';
import type { WsExtension } from './ws-extension.js';

/** Within the 3 s of an api's `stop` (02 §8), with some margin. */
const LIMIT = millis(2500);

/** A listener that is not started, so it opens no socket. */
function listener(...extensions: readonly WsExtension[]) {
  const clock = new FakeClock();
  const log = new FakeLogger();
  const built = createWsListener({
    apiId: apiId('ws'),
    kapsleVersion: '1.2.3',
    messaging: new FakeMessaging(clock),
    listen: { host: '127.0.0.1', port: 0 },
    mdns: false,
    extensions: extensions.map((extension, i) => ({ id: `ext${String(i)}`, extension })),
    clock,
    log,
  });
  return { listener: built, clock, log };
}

/** Whether `promise` has resolved. */
function watch(promise: Promise<void>): { readonly done: boolean } {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  return {
    get done() {
      return done;
    },
  };
}

const never = (): Promise<void> => new Promise<void>(() => undefined);
const hanging = (): WsExtension => ({ stop: never });

describe('stop: the time limit of an api', () => {
  it("[02 §8] an extension's stop() never settles → stop() resolves within 2.5 s", async () => {
    const { listener: api, clock } = listener(hanging());

    const stopped = watch(api.stop());
    await clock.advance(LIMIT);

    expect(stopped.done).toBe(true);
  });

  it('[02 §8] the same after drain() → stop() resolves within 2.5 s of its own call', async () => {
    const { listener: api, clock } = listener(hanging());
    const drained = watch(api.drain());
    await clock.advance(millis(2000));
    expect(drained.done).toBe(true);

    const stopped = watch(api.stop());
    await clock.advance(LIMIT);

    expect(stopped.done).toBe(true);
  });

  it('[02 §8] several stop() never settle → one limit for all of them together', async () => {
    const { listener: api, clock } = listener(hanging(), hanging(), hanging());

    const stopped = watch(api.stop());
    await clock.advance(LIMIT);

    expect(stopped.done).toBe(true);
  });

  it('[33 §7] a late extension is logged as warn', async () => {
    const { listener: api, clock, log } = listener(hanging());

    void api.stop();
    await clock.advance(LIMIT);

    expect(log.entries.filter((entry) => entry.level === 'warn')).not.toEqual([]);
  });

  it('[33 §7] the stop() of the other extensions is called, also of those after the hanging one', async () => {
    const before = vi.fn(() => Promise.resolve());
    const after = vi.fn(() => Promise.resolve());
    const { listener: api, clock } = listener({ stop: before }, hanging(), { stop: after });

    const stopped = watch(api.stop());
    await clock.advance(LIMIT);

    expect(before).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
    expect(stopped.done).toBe(true);
  });

  it('[33 §7] a failing stop() next to a hanging one is still logged', async () => {
    const boom = new Error('boom');
    const { listener: api, clock, log } = listener(hanging(), { stop: () => Promise.reject(boom) });

    const stopped = watch(api.stop());
    await clock.advance(LIMIT);

    expect(log.entries).toContainEqual(expect.objectContaining({ level: 'error', err: boom }));
    expect(stopped.done).toBe(true);
  });
});
