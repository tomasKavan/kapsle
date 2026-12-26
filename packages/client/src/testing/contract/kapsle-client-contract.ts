import { describe, expect, it } from 'vitest';

import { ClientError } from '../../client-error.js';
import type { KapsleClient } from '../../kapsle-client.js';
import type { Value } from '../../value.js';
import type { WireEvent } from '../../wire-event.js';

/** A client and the world behind its api. */
export interface KapsleClientHarness {
  /** Open. */
  readonly client: KapsleClient;
  /** Two settable addresses of one device, both `false` at the start. */
  readonly addresses: readonly [string, string];
  /** The device tail that covers both. */
  readonly device: string;
  /** A pattern that covers both. */
  readonly pattern: string;
  /** An address whose requests fail. */
  readonly failing: string;
  /** The driver changes a value by itself. */
  change(address: string, value: Value): Promise<void>;
  /** The connection is lost; resolves once the client knows. */
  drop(): Promise<void>;
  /** Resolves once the client is `open` again. */
  restore(): Promise<void>;
}

/** A subscriber that can be waited on. It waits for an event, never for a time. */
function subscriber(client: KapsleClient, address: string) {
  const events: WireEvent[] = [];
  const waiting = new Set<() => void>();
  const off = client.subscribe(address, (event) => {
    events.push(event);
    for (const check of [...waiting]) check();
  });
  /** Resolves once `done` holds for the events so far. */
  const until = (done: () => boolean): Promise<void> =>
    new Promise((resolve) => {
      const check = (): void => {
        if (!done()) return;
        waiting.delete(check);
        resolve();
      };
      waiting.add(check);
      check();
    });
  /** Resolves once an event of `of` with `value` has arrived. */
  const got = (of: string, value: Value): Promise<void> =>
    until(() => events.some((e) => e.address === of && e.value === value));
  return { events, off, until, got };
}

const CONNECTION_LOST = { error: { kind: 'ws', code: 'connection-lost' } };

/**
 * What every `KapsleClient` promises (33 §13.1).
 *
 * @param make a new harness for each case
 */
export function kapsleClientContract(
  make: () => KapsleClientHarness | Promise<KapsleClientHarness>,
): void {
  describe('[33 §13.1] kapsleClientContract', () => {
    it('[33 §13.1] a subscription starts with the current value', async () => {
      const h = await make();
      const [a] = h.addresses;

      const sub = subscriber(h.client, a);
      await sub.until(() => sub.events.length > 0);

      expect(sub.events[0]).toMatchObject({ address: a, value: false });
    });

    it('[33 §13.1] set resolves with the echo and the subscriber hears the change', async () => {
      const h = await make();
      const [a] = h.addresses;
      const sub = subscriber(h.client, a);
      await sub.got(a, false);

      await expect(h.client.set(a, true)).resolves.toBe(true);

      await sub.got(a, true);
      await expect(h.client.get(a)).resolves.toBe(true);
    });

    it('[33 §13.1] a failed request rejects with ClientError', async () => {
      const h = await make();

      await expect(h.client.get(h.failing)).rejects.toBeInstanceOf(ClientError);
      await expect(h.client.set(h.failing, true)).rejects.toBeInstanceOf(ClientError);
      await expect(h.client.call(h.failing)).rejects.toBeInstanceOf(ClientError);
    });

    it('[33 §13.1] a lost connection rejects what is in flight', async () => {
      const h = await make();
      const [a] = h.addresses;

      const lost = expect(h.client.get(a)).rejects.toMatchObject(CONNECTION_LOST);
      await h.drop();

      await lost;
    });

    it('[33 §13.1] a request while not open rejects and is never applied', async () => {
      const h = await make();
      const [a] = h.addresses;
      await h.drop();

      await expect(h.client.set(a, true)).rejects.toMatchObject(CONNECTION_LOST);
      await h.restore();

      await expect(h.client.get(a)).resolves.toBe(false);
    });

    it('[33 §13.1] a subscription made while not open delivers once open', async () => {
      const h = await make();
      const [a] = h.addresses;
      await h.drop();

      const sub = subscriber(h.client, a);
      expect(sub.events).toEqual([]);
      await h.restore();

      await sub.got(a, false);
    });

    it('[33 §13.1] a reconnect gives the current value first', async () => {
      const h = await make();
      const [a] = h.addresses;
      const sub = subscriber(h.client, a);
      await sub.got(a, false);
      await h.drop();
      const before = sub.events.length;

      await h.change(a, true);
      await h.restore();
      await sub.until(() => sub.events.length > before);

      expect(sub.events[before]).toMatchObject({ address: a, value: true });
    });

    it.each(['device', 'pattern'] as const)(
      '[33 §13.1] a subscription to a %s covers both addresses until unsubscribed',
      async (kind) => {
        const h = await make();
        const [a, b] = h.addresses;
        const sub = subscriber(h.client, h[kind]);
        await sub.got(a, false);
        await sub.got(b, false);
        await h.change(b, true);
        await sub.got(b, true);

        const witness = subscriber(h.client, a);
        await witness.got(a, false);
        sub.off();
        const before = sub.events.length;
        await h.change(a, true);
        await witness.got(a, true);

        expect(sub.events).toHaveLength(before);
      },
    );
  });
}
