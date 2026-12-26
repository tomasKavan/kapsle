/** Helpers for the subscription, event and loss cases of 33 §13. */
import type { Method, Value, WireResponse } from '@kapsle/client';
import { FixtureDriver } from '@kapsle/driver-kit/testing';
import { driverId, tail, type Request, type Response } from '@kapsle/module-sdk';
import { fakeContext, type FakeMessaging } from '@kapsle/module-sdk/testing';
import { z } from 'zod';

import type { FakeWireClient } from './fake-wire-client.js';
import { door, safe, vault, type LinkSetup } from './relay-fixtures.js';
import type { Rig } from './session-host-fixtures.js';

/** An event frame as the client read it (33 §3). */
export interface Pushed {
  readonly address: string;
  readonly seq?: number | undefined;
  readonly value?: Value | undefined;
  readonly error?: { readonly kind: string } | undefined;
}

const eventSchema: z.ZodType<Pushed> = z.strictObject({
  address: z.string(),
  seq: z.number().optional(),
  value: z.custom<Value>().optional(),
  error: z.looseObject({ kind: z.string() }).optional(),
});

const isEvent = (frame: Value): boolean =>
  typeof frame === 'object' && frame !== null && 'address' in frame;

/** The events among the frames the client read, from the frame `from` on. */
export function events(client: FakeWireClient, from = 0): Pushed[] {
  return client.received
    .slice(from)
    .filter(isEvent)
    .map((frame) => eventSchema.parse(frame));
}

/** Those of {@link events} at `address`. */
export function eventsAt(client: FakeWireClient, address: string, from = 0): Pushed[] {
  return events(client, from).filter((event) => event.address === address);
}

/** Where the client stands now, for the `from` of {@link events}. */
export const mark = (client: FakeWireClient): number => client.received.length;

const answered = z.custom<WireResponse>(
  (msg) => typeof msg === 'object' && msg !== null && 're' in msg,
);

let sent = 0;

/** Sends a request with a new id and lets the host settle. */
export async function send(
  r: Rig,
  client: FakeWireClient,
  method: Method,
  address: string,
  more: { readonly payload?: Value; readonly options?: Record<string, Value> } = {},
): Promise<WireResponse> {
  sent += 1;
  const id = `s${String(sent)}`;
  client.send(z.json().parse({ id, address, method, ...more }));
  await r.settle();
  for (const frame of client.received) {
    const parsed = answered.safeParse(frame);
    if (parsed.success && parsed.data.re === id) return parsed.data;
  }
  throw new Error(`no response to ${method} ${address}`);
}

/** `SUBSCRIBE`s each address and expects `ok`. */
export async function subscribe(
  r: Rig,
  client: FakeWireClient,
  ...addresses: readonly string[]
): Promise<void> {
  for (const address of addresses) {
    const res = await send(r, client, 'SUBSCRIBE', address);
    if (!res.ok) throw new Error(`SUBSCRIBE ${address} refused: ${res.error.kind}`);
  }
}

/** The api's internal subscriptions, without the one it follows each table by. */
export function internal(messaging: FakeMessaging): string[] {
  return messaging
    .listSubscriptions()
    .filter((address) => !address.endsWith(':$introspect'))
    .sort();
}

/**
 * A new process of the driver `id`: a new table, `seq` from 0. `messaging` replays the want-list to
 * it, then fires `onLink(id, true)` (05 §4).
 */
export function respawn(
  messaging: FakeMessaging,
  id: string,
  bind: NonNullable<LinkSetup['bind']>,
  answer?: (req: Request) => Promise<Response> | undefined,
): { readonly driver: FixtureDriver; readonly requests: readonly Request[] } {
  const ctx = fakeContext({ id: driverId(id) });
  for (const type of [vault, safe, door]) ctx.plugins.add('device', type.kind, type);
  const driver = new FixtureDriver(ctx);
  bind(driver);
  driver.attach();
  const { peer } = driver;
  if (typeof peer === 'function') throw new Error('the peer of a FixtureDriver is an object');
  const requests: Request[] = [];
  messaging.peer(driverId(id), {
    ...peer,
    onRequest: (req) => {
      requests.push(req);
      return answer?.(req) ?? peer.onRequest(req);
    },
  });
  return { driver, requests };
}

/** Binds a {@link vault} at each tail, its `level` as given. */
export function vaults(levels: Readonly<Record<string, number>>): NonNullable<LinkSetup['bind']> {
  return (driver) => {
    for (const [at, level] of Object.entries(levels)) {
      driver.bind(tail(at), vault, { '@': { on: false }, level, pin: '1234' });
    }
  };
}
