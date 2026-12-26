import type { Value } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { address, tail, type Address, type Tail } from '../../address.js';
import { deadlineFrom } from '../../deadline.js';
import { driverId, type DriverId } from '../../driver-id.js';
import type { Event, Method, Request, Response } from '../../envelope.js';
import { messageId } from '../../message-id.js';
import type { MessagingHandle } from '../../messaging-handle.js';
import { millis } from '../../millis.js';
import type { FakeClock } from '../fake-clock.js';
import type { Peer } from '../fake-messaging.js';

/** One module under test and the world around it. */
export interface MessagingHarness {
  /** The module's own handle, with no handler and no peer yet. */
  readonly messaging: MessagingHandle;
  /** The clock the deadlines run on. */
  readonly clock: FakeClock;
  /** Links the module to a driver; the link is up. */
  readonly peer: (id: DriverId, peer: Peer) => void;
  readonly linkDown: (id: DriverId) => void;
  readonly linkUp: (id: DriverId) => void;
  /** The whole list of private peers (05 §4). */
  readonly privateLinks: (...ids: DriverId[]) => void;
  /** A request of a consumer to the module as a driver. */
  readonly request: (req: {
    address: Address;
    method: Method;
    payload?: Value;
  }) => Promise<Response>;
}

const kv = driverId('kv');
const one = address(kv, tail('DI', '01'));
const two = address(kv, tail('DI', '02'));
const all = address(kv, tail('DI', '*'));

function failed(kind: 'not-ready' | 'internal-error' | 'deadline-exceeded' | 'link-down'): object {
  return { ok: false, error: { kind } };
}

/** A peer that answers a `GET` with its current value and emits on demand. */
function device(start: Readonly<Record<string, Value>>) {
  const values = new Map(Object.entries(start));
  const listeners = new Set<(tail: Tail, value: Value) => void>();
  const gets: string[] = [];
  return {
    gets,
    onRequest: (req: Request): Promise<Response> => {
      // With or without the driver id: a real driver gets the tail alone (05 §4).
      const asked: string = req.address.slice(req.address.indexOf(':') + 1);
      if (req.method === 'GET') gets.push(asked);
      const body = values.get(asked) ?? null;
      return Promise.resolve({ v: 1, id: messageId(`re-${req.id}`), re: req.id, ok: true, body });
    },
    onEmit: (listener: (tail: Tail, value: Value) => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    expand: (pattern: Tail): readonly Tail[] =>
      pattern === 'DI.*' ? [tail('DI', '01'), tail('DI', '02')] : [pattern],
    emit(changed: Tail, value: Value): void {
      values.set(changed, value);
      for (const listener of listeners) listener(changed, value);
    },
  };
}

/** A peer that keeps each request and answers it. */
function recording(seen: Request[]): (req: Request) => Promise<Response> {
  return (req) => {
    seen.push(req);
    const id = messageId(`re-${req.id}`);
    return Promise.resolve({ v: 1, id, re: req.id, ok: true, body: null });
  };
}

/** A peer that never answers. */
function silent(): Promise<Response> {
  return new Promise(() => undefined);
}

/** Lets what is queued be delivered. No time passes. */
function settle(clock: FakeClock): Promise<void> {
  return clock.advance(millis(0));
}

/** A link may reconnect with a backoff (05 §11); this is past it. */
function reconnect(clock: FakeClock): Promise<void> {
  return clock.advance(millis(60_000));
}

/** Records what a subscription got as `[address, value]`. */
function recorder(): { got: [Address, Value][]; onEvent: (event: Event) => void } {
  const got: [Address, Value][] = [];
  return { got, onEvent: (event) => got.push([event.address, event.value]) };
}

/**
 * What the dispatcher and `FakeMessaging` both promise (05 §13).
 *
 * @param make a new harness for each case
 */
export function messagingContract(make: () => MessagingHarness | Promise<MessagingHarness>): void {
  describe('[05 §13] messagingContract', () => {
    it('[05 §13] request() before onRequest answers not-ready', async () => {
      const { request } = await make();

      for (const method of ['GET', 'SET', 'CALL'] as const) {
        await expect(request({ address: one, method })).resolves.toMatchObject(failed('not-ready'));
      }
    });

    it('[05 §13] a handler that throws answers internal-error; nothing rejects', async () => {
      const { messaging, request } = await make();

      messaging.onRequest(() => {
        throw new Error('bug');
      });
      await expect(request({ address: one, method: 'GET' })).resolves.toMatchObject(
        failed('internal-error'),
      );

      messaging.onRequest(() => Promise.reject(new Error('bug')));
      await expect(request({ address: one, method: 'GET' })).resolves.toMatchObject(
        failed('internal-error'),
      );
    });

    it('[05 §13] subscribe on an active address replaces the handler', async () => {
      const { messaging, clock, peer } = await make();
      const driver = device({ 'DI.01': false });
      peer(kv, driver);
      const first = recorder();
      const second = recorder();
      messaging.subscribe(one, first.onEvent);
      await settle(clock);
      messaging.subscribe(one, second.onEvent);
      await settle(clock);
      const before = first.got.length;

      driver.emit(tail('DI', '01'), true);
      await settle(clock);

      expect(first.got).toHaveLength(before);
      expect(second.got.at(-1)).toEqual([one, true]);
      expect(messaging.listSubscriptions()).toEqual([one]);
    });

    it("[05 §13] first events are current values, one GET per tail of the peer's expand", async () => {
      const { messaging, clock, peer } = await make();
      const driver = device({ 'DI.01': false, 'DI.02': true });
      peer(kv, driver);
      const sub = recorder();

      messaging.subscribe(all, sub.onEvent);
      await settle(clock);

      expect(driver.gets).toEqual(['DI.01', 'DI.02']);
      expect(sub.got).toEqual([
        [one, false],
        [two, true],
      ]);
    });

    it('[05 §13] listSubscriptions() reads back the want-list; unsubscribe removes from it', async () => {
      const { messaging, clock, peer } = await make();
      const driver = device({ 'DI.01': false, 'DI.02': false });
      peer(kv, driver);
      const sub = recorder();

      messaging.subscribe(one, sub.onEvent);
      messaging.subscribe(two, sub.onEvent);
      expect(messaging.listSubscriptions()).toEqual([one, two]);
      await settle(clock);
      messaging.unsubscribe(one);
      expect(messaging.listSubscriptions()).toEqual([two]);
      await settle(clock);
      const before = sub.got.length;

      driver.emit(tail('DI', '01'), true);
      await settle(clock);

      expect(sub.got).toHaveLength(before);
    });

    it('[05 §13] an emit of the peer reaches every subscription that covers it', async () => {
      const { messaging, clock, peer } = await make();
      const driver = device({ 'DI.01': false, 'DI.02': false });
      peer(kv, driver);
      const exact = recorder();
      const pattern = recorder();
      const other = recorder();
      messaging.subscribe(one, exact.onEvent);
      messaging.subscribe(all, pattern.onEvent);
      messaging.subscribe(two, other.onEvent);
      await settle(clock);
      for (const sub of [exact, pattern, other]) sub.got.length = 0;

      driver.emit(tail('DI', '01'), true);
      await settle(clock);

      expect(exact.got).toEqual([[one, true]]);
      expect(pattern.got).toEqual([[one, true]]);
      expect(other.got).toEqual([]);
    });

    it('[05 §13] linkUp replays the want-list', async () => {
      const { messaging, clock, peer, linkDown, linkUp } = await make();
      const driver = device({ 'DI.01': false });
      peer(kv, driver);
      const sub = recorder();
      messaging.subscribe(one, sub.onEvent);
      await settle(clock);

      linkDown(kv);
      await settle(clock);
      driver.emit(tail('DI', '01'), true);
      await settle(clock);
      expect(sub.got).toEqual([[one, false]]);

      linkUp(kv);
      await reconnect(clock);

      expect(sub.got).toEqual([
        [one, false],
        [one, true],
      ]);
    });

    it('[05 §13] no answer by the deadline on ctx.clock: deadline-exceeded', async () => {
      const { messaging, clock, peer } = await make();
      peer(kv, silent);
      let answer: Response | undefined;
      void messaging.get(one, deadlineFrom(clock, millis(100))).then((res) => (answer = res));

      await clock.advance(millis(99));
      expect(answer).toBeUndefined();
      await clock.advance(millis(1));

      expect(answer).toMatchObject(failed('deadline-exceeded'));
    });

    it('[05 §4] no deadline given: deadline-exceeded at 5000 ms, not before', async () => {
      const { messaging, clock, peer } = await make();
      peer(kv, silent);
      let answer: Response | undefined;
      void messaging.get(one).then((res) => (answer = res));

      await clock.advance(millis(4999));
      expect(answer).toBeUndefined();
      await clock.advance(millis(1));

      expect(answer).toMatchObject(failed('deadline-exceeded'));
    });

    it("[05 §13] linkDown and linkUp fire onLink and change links(); onLink's return stops it", async () => {
      const { messaging, clock, peer, linkDown, linkUp } = await make();
      peer(kv, device({}));
      await settle(clock);
      const seen: [DriverId, boolean][] = [];
      const stop = messaging.onLink((driver, up) => seen.push([driver, up]));

      linkDown(kv);
      await settle(clock);
      expect(messaging.links()).toEqual([{ driver: kv, up: false }]);
      await expect(messaging.get(one)).resolves.toMatchObject(failed('link-down'));

      linkUp(kv);
      await reconnect(clock);
      expect(messaging.links()).toEqual([{ driver: kv, up: true }]);
      expect(seen).toEqual([
        [kv, false],
        [kv, true],
      ]);

      stop();
      linkDown(kv);
      await settle(clock);
      expect(seen).toHaveLength(2);
    });

    it('[05 §13] privateLinks fires onLink and changes links()', async () => {
      const { messaging, clock, peer, privateLinks } = await make();
      peer(kv, device({}));
      await settle(clock);
      const seen: [DriverId, boolean][] = [];
      messaging.onLink((driver, up) => seen.push([driver, up]));

      privateLinks(kv);
      await settle(clock);
      expect(messaging.links()).toEqual([{ driver: kv, up: true, private: true }]);

      privateLinks();
      await settle(clock);
      expect(messaging.links()).toEqual([{ driver: kv, up: true }]);
      expect(seen).toEqual([
        [kv, true],
        [kv, true],
      ]);
    });

    it('[05 §13] withClient: get, set and call reach the handler with that origin.client', async () => {
      const { messaging, clock, peer } = await make();
      const seen: Request[] = [];
      peer(kv, recording(seen));
      await settle(clock);
      const session = messaging.withClient('session-1');

      await session.get(one);
      await session.set(one, true);
      await session.call(one);

      expect(seen.map((req) => [req.method, req.origin.client])).toEqual([
        ['GET', 'session-1'],
        ['SET', 'session-1'],
        ['CALL', 'session-1'],
      ]);
    });

    it('[05 §13] the same calls without withClient have no origin.client', async () => {
      const { messaging, clock, peer } = await make();
      const seen: Request[] = [];
      peer(kv, recording(seen));
      await settle(clock);
      // a client of one handle does not stick to the module's own
      await messaging.withClient('session-1').get(one);
      seen.length = 0;

      await messaging.get(one);
      await messaging.set(one, true);
      await messaging.call(one);

      expect(seen).toHaveLength(3);
      for (const req of seen) expect(req.origin).not.toHaveProperty('client');
    });

    it('[05 §13] CallHandle.id is the id the handler sees, also through withClient', async () => {
      const { messaging, clock, peer } = await make();
      const seen: Request[] = [];
      peer(kv, recording(seen));
      await settle(clock);

      const own = messaging.call(one);
      const session = messaging.withClient('session-1').call(one);
      const ids = [own.id, session.id];
      await own;
      await session;

      expect(seen.map((req) => req.id)).toEqual(ids);
      expect(new Set(ids).size).toBe(2);
    });
  });
}
