/** A session host over fixture drivers, for the relay cases of 33 §13. */
import type { Limits, WireRequest, WireResponse } from '@kapsle/client';
import { FixtureDriver, type FixtureDevice } from '@kapsle/driver-kit/testing';
import {
  createKit,
  driverId,
  messageId,
  tail,
  type ChannelType,
  type DeviceType,
  type MethodType,
  type ReadingType,
  type Request,
  type Response,
} from '@kapsle/module-sdk';
import { FakeClock, fakeContext, FakeMessaging } from '@kapsle/module-sdk/testing';
import { z } from 'zod';

import type { WsExtension } from '../ws-extension.js';
import type { FakeWireClient } from './fake-wire-client.js';
import { deferred, rig, type Backpressure, type Rig } from './session-host-fixtures.js';

const { device, reading, channel, method, Values } = createKit('device');

const forbidden = { inClients: 'forbidden' } as const;

/** Two fields a client may see, `@` and `level`, and two it may not, `pin` and `wipe`. */
export const vault: DeviceType<{
  readonly '@': ChannelType<{ readonly on: boolean }>;
  readonly level: ReadingType<number>;
  readonly pin: ChannelType<string>;
  readonly wipe: MethodType<string, string>;
}> = device('test.vault', {
  '@': channel(Values.struct({ on: Values.bool() }), { subscribe: true }),
  level: reading(Values.uint16(), { subscribe: true }),
  pin: channel(Values.string(), { access: forbidden, subscribe: true }),
  wipe: method('mutates', Values.string(), Values.string(), { access: forbidden }),
});

/** The same fields as {@link vault} under another kind, for a change of the table. */
export const safe: typeof vault = device('test.safe', vault.fields);

const signed = Values.struct({ by: Values.actor(), note: Values.string() });

const doorArgs = Values.struct({
  by: Values.actor(),
  note: Values.string(),
  inner: Values.optional(signed),
  list: Values.optional(Values.array(signed)),
  map: Values.optional(Values.record(signed)),
  choice: Values.optional(Values.union('t', { signed })),
});

/** A method with `actor` members at the top of its arguments and nested in them. */
export const door: DeviceType<{ readonly '@': MethodType<string, unknown> }> = device('test.door', {
  '@': method<string, unknown>('mutates', Values.string(), doorArgs),
});

export interface Linked {
  readonly driver: FixtureDriver;
  /** Every request that reached the driver, the api's own reads included. */
  readonly requests: readonly Request[];
  /** Those of {@link requests} at the tail `at`. */
  reached(at: string): readonly Request[];
  /** Holds every later request to the tail `at` until the returned function is called. */
  hold(at: string): () => void;
}

export interface LinkSetup {
  /** Binds the devices; `attach()` follows. */
  readonly bind?: (driver: FixtureDriver) => void;
  /** Answers in the driver's place; `undefined` leaves the request to the driver. */
  readonly answer?: (req: Request, at: string) => Promise<Response> | undefined;
  /** The api's read of `$introspect` gets no answer, so the api has no introspection. */
  readonly silentIntrospection?: boolean;
  /** The link is down when the host is built; `messaging.linkUp` brings it up. */
  readonly down?: boolean;
}

function link(id: string, setup: LinkSetup, messaging: FakeMessaging): Linked {
  const ctx = fakeContext({ id: driverId(id) });
  for (const type of [vault, safe, door]) ctx.plugins.add('device', type.kind, type);
  const driver = new FixtureDriver(ctx);
  setup.bind?.(driver);
  driver.attach();
  const { peer } = driver;
  if (typeof peer === 'function') throw new Error('the peer of a FixtureDriver is an object');

  const requests: Request[] = [];
  const held = new Map<string, Promise<void>>();
  const tailOf = (req: Request): string => req.address.slice(req.address.indexOf(':') + 1);
  const hold = (at: string): (() => void) => {
    const { promise, resolve } = deferred();
    held.set(at, promise);
    return () => {
      held.delete(at);
      resolve();
    };
  };
  if (setup.silentIntrospection === true) hold('$introspect');
  messaging.peer(driverId(id), {
    ...peer,
    onRequest: async (req) => {
      requests.push(req);
      await held.get(tailOf(req));
      return setup.answer?.(req, tailOf(req)) ?? peer.onRequest(req);
    },
  });
  if (setup.down === true) messaging.linkDown(driverId(id));
  return {
    driver,
    requests,
    reached: (at) => requests.filter((req) => tailOf(req) === at),
    hold,
  };
}

const response = z.custom<WireResponse>(
  (msg) => typeof msg === 'object' && msg !== null && 're' in msg,
);

/** Every response the client got to the request `id`. */
export function responses(client: FakeWireClient, id: string): WireResponse[] {
  return client.received.flatMap((frame) => {
    const parsed = response.safeParse(frame);
    return parsed.success && parsed.data.re === id ? [parsed.data] : [];
  });
}

/** The one response the client got to the request `id`. */
export function responseTo(client: FakeWireClient, id: string): WireResponse {
  const all = responses(client, id);
  const [got] = all;
  if (got === undefined || all.length > 1) {
    throw new Error(`${String(all.length)} responses to ${id}`);
  }
  return got;
}

/** A driver written by hand: its introspection `type` is not `driver-kit`. */
export const handMade: LinkSetup = {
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

/** What the client asks; `id` is made up and `method` is `GET` when left out. */
export type Asked = Omit<WireRequest, 'id' | 'method'> & {
  readonly id?: string;
  readonly method?: WireRequest['method'];
};

export interface RelayRig<K extends string> extends Rig {
  readonly messaging: FakeMessaging;
  readonly links: Readonly<Record<K, Linked>>;
  /** Sends a request, lets the host settle and returns its one response. */
  ask(client: FakeWireClient, asked: Asked): Promise<WireResponse>;
}

/** The api's messaging on a fake clock, with a fixture driver behind each link. */
export function linkDrivers<K extends string>(
  setups: Readonly<Record<K, LinkSetup>>,
): {
  readonly clock: FakeClock;
  readonly messaging: FakeMessaging;
  readonly links: Readonly<Record<K, Linked>>;
} {
  const clock = new FakeClock();
  const messaging = new FakeMessaging(clock, driverId('ws'));
  // `Object.fromEntries` forgets the keys
  const links = z
    .custom<Record<K, Linked>>()
    .parse(
      Object.fromEntries(
        Object.entries<LinkSetup>(setups).map(([id, setup]) => [id, link(id, setup, messaging)]),
      ),
    );
  return { clock, messaging, links };
}

/** The host of the api `ws`, its drivers linked before it is built. */
export function relayRig<K extends string>(
  setups: Readonly<Record<K, LinkSetup>>,
  extensions: readonly WsExtension[] = [],
  limits?: Partial<Limits>,
  backpressure?: Backpressure,
): RelayRig<K> {
  const { clock, messaging, links } = linkDrivers(setups);
  const r = rig(extensions, limits, { clock, messaging }, backpressure);
  return { ...r, messaging, links, ask: asking(r) };
}

/** {@link RelayRig.ask} for the host of `r`. */
export function asking(r: Rig): RelayRig<never>['ask'] {
  let asked = 0;
  return async (client, request) => {
    asked += 1;
    const { id = `c${String(asked)}`, method: op = 'GET', ...rest } = request;
    client.send(z.json().parse({ ...rest, id, method: op }));
    await r.settle();
    return responseTo(client, id);
  };
}

export interface House {
  /** A {@link vault}: `@` is off, `level` 7, `pin` '1234'. */
  readonly r1: FixtureDevice<(typeof vault)['fields']>;
  /** A {@link door}. */
  readonly front: FixtureDevice<(typeof door)['fields']>;
}

/** A link setup with the devices `r1` and `front`, which the test reaches as `devices`. */
export function house(): LinkSetup & { readonly devices: House } {
  let bound: House | undefined;
  const devices = (): House => {
    if (bound === undefined) throw new Error('the house is not linked yet');
    return bound;
  };
  return {
    devices: {
      get r1() {
        return devices().r1;
      },
      get front() {
        return devices().front;
      },
    },
    bind: (driver) => {
      bound = {
        r1: driver.bind(tail('r1'), vault, { '@': { on: false }, level: 7, pin: '1234' }),
        front: driver.bind(tail('front'), door),
      };
    },
  };
}
