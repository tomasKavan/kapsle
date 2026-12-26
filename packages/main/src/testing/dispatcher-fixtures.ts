// Dispatchers joined without a socket, and the test's own ends of a link: a consumer and a provider
// that speak frames, so what crosses the link can be read and made up.
import {
  address,
  apiId,
  driverId,
  messageId,
  millis,
  parseAddress,
  seq,
  tail,
} from '@kapsle/module-sdk';
import type {
  Address,
  DriverId,
  ErrorKind,
  Event,
  InstanceKind,
  Method,
  Request,
  Response,
  Value,
} from '@kapsle/module-sdk';
import { FakeClock, FakeLogger } from '@kapsle/module-sdk/testing';

import {
  createSuspendableDispatcher,
  type Dispatcher,
  type SuspendableDispatcher,
} from '../dispatcher.js';
import { isLinkEnvelope, type LinkEnvelope, type WireRequest } from '../link-envelope.js';
import type { LinkHello } from '../link-hello.js';
import { linkSocketPath } from '../link-socket-path.js';
import { FakeLinkNet, type JoinedLink } from './fake-link-net.js';
import type { FakeLinkSocket } from './fake-link-socket.js';
import { frameOf, written } from './link-frame-fixtures.js';

export const RUNTIME_DIR = '/run/kapsle';
export const kv: DriverId = driverId('kv');

export function socketPath(driver: DriverId): string {
  return linkSocketPath(RUNTIME_DIR, driver);
}

/** `kv:<text>`, or the same on another driver. */
export function at(text: string, driver: DriverId = kv): Address {
  return address(driver, tail(text));
}

/** Dispatchers on one net and one clock. */
export interface World {
  readonly clock: FakeClock;
  readonly net: FakeLinkNet;
  readonly log: FakeLogger;
  /** An instance on the shared net; `own` and `ownLog` give it a clock and a log of its own. */
  dispatcher(
    id: string,
    instanceType: InstanceKind,
    links?: readonly DriverId[],
    own?: FakeClock,
    ownLog?: FakeLogger,
  ): Promise<SuspendableDispatcher>;
  /** Lets what is queued be delivered. No time passes. */
  settle(): Promise<void>;
  /** Past any backoff of a reconnect (05 §11). */
  reconnect(): Promise<void>;
  /** The last connection to `driver` that joined two dispatchers. */
  link(driver?: DriverId): JoinedLink;
  /** Drops the link and keeps it down until `linkUp`. */
  linkDown(driver?: DriverId): void;
  linkUp(driver?: DriverId): void;
}

export function world(): World {
  const clock = new FakeClock();
  const net = new FakeLinkNet({ joined: true });
  const log = new FakeLogger();
  return {
    clock,
    net,
    log,
    dispatcher(id, instanceType, links = [], own = clock, ownLog = log) {
      const instanceId = instanceType === 'api' ? apiId(id) : driverId(id);
      return createSuspendableDispatcher(
        { instanceId, instanceType, runtimeDir: RUNTIME_DIR, links, clock: own, log: ownLog },
        { net },
      );
    },
    settle: () => clock.advance(millis(0)),
    reconnect: () => clock.advance(millis(60_000)),
    link(driver = kv) {
      const link = net.links.filter(({ path }) => path === socketPath(driver)).at(-1);
      if (link === undefined) throw new Error(`no link to ${driver}`);
      return link;
    },
    linkDown(driver = kv) {
      net.refuse(socketPath(driver), 'connect ECONNREFUSED');
      this.link(driver).accepting.drop();
    },
    linkUp(driver = kv) {
      net.serve(socketPath(driver));
    },
  };
}

export function ok(req: Request, body: Value): Promise<Response> {
  return Promise.resolve({ v: 1, id: messageId(`re-${req.id}`), re: req.id, ok: true, body });
}

export function refuse(req: Request, kind: Exclude<ErrorKind, 'domain-error'>): Promise<Response> {
  return Promise.resolve({
    v: 1,
    id: messageId(`re-${req.id}`),
    re: req.id,
    ok: false,
    error: { kind, detail: kind },
  });
}

export interface Device {
  /** Every request the handler got. */
  readonly seen: readonly Request[];
  /** Changes a value and emits it. */
  set(changed: string, value: Value): void;
}

/** A driver whose handler answers a `GET` with the current value of the tail it is asked for. */
export function device(driver: Dispatcher, start: Readonly<Record<string, Value>> = {}): Device {
  const values = new Map(Object.entries(start));
  const seen: Request[] = [];
  driver.messaging.onRequest((req) => {
    seen.push(req);
    return ok(req, values.get(req.address) ?? null);
  });
  return {
    seen,
    set(changed, value) {
      values.set(changed, value);
      driver.messaging.emit(changed, value);
    },
  };
}

function isEvent(envelope: LinkEnvelope): envelope is Event {
  return 'seq' in envelope;
}

function isResponse(envelope: LinkEnvelope): envelope is Response {
  return 're' in envelope;
}

function isRequest(envelope: LinkEnvelope): envelope is WireRequest {
  return 'method' in envelope;
}

function envelopes(socket: FakeLinkSocket): LinkEnvelope[] {
  return written(socket).filter(isLinkEnvelope);
}

/** What a request of the test's consumer may set besides its method and tail. */
export interface Extra {
  readonly id?: string;
  readonly payload?: Value;
  readonly options?: Readonly<Record<string, Value>>;
  readonly origin?: Request['origin'];
  /** Time left in ms, 5000 without. */
  readonly deadline?: number;
}

export interface Consumer {
  readonly socket: FakeLinkSocket;
  /** Returns the id of the request. */
  send(method: Method, to: string, extra?: Extra): string;
  answer(id: string): Response | undefined;
  /** Sends a request and returns what has answered it, without time passing. */
  ask(method: Method, to: string, extra?: Extra): Promise<Response | undefined>;
  events(): Event[];
}

/** The test dials a driver and speaks the wire itself. */
export async function consumer(
  w: World,
  driver: DriverId = kv,
  hello: LinkHello = { v: 1, instanceId: apiId('ws'), instanceType: 'api' },
): Promise<Consumer> {
  const socket = w.net.dial(socketPath(driver));
  socket.receive(frameOf(hello));
  await w.settle();
  let sent = 0;
  const responses = (): Response[] => envelopes(socket).filter(isResponse);
  const send = (method: Method, to: string, extra: Extra = {}): string => {
    sent += 1;
    const id = extra.id ?? `${hello.instanceId}-${String(sent)}`;
    const request: WireRequest = {
      v: 1,
      id: messageId(id),
      address: at(to, driver),
      method,
      deadline: millis(extra.deadline ?? 5_000),
      origin: extra.origin ?? {
        instanceId: hello.instanceId,
        instanceType: hello.instanceType,
      },
      ...(extra.payload === undefined ? {} : { payload: extra.payload }),
      ...(extra.options === undefined ? {} : { options: extra.options }),
    };
    socket.receive(frameOf(request));
    return id;
  };
  const answer = (id: string): Response | undefined => responses().find((res) => res.re === id);
  return {
    socket,
    send,
    answer,
    async ask(method, to, extra) {
      const id = send(method, to, extra);
      await w.settle();
      return answer(id);
    },
    events: () => envelopes(socket).filter(isEvent),
  };
}

export interface Provider {
  /** The connection that is up, or was last. */
  socket(): FakeLinkSocket;
  /** What came over that connection. */
  requests(): WireRequest[];
  event(changed: string, value: Value, order: number): void;
}

/** The test listens in place of a driver. Call it before the consumer is created. */
export function provider(w: World, driver: DriverId = kv): Provider {
  const path = socketPath(driver);
  w.net.serve(path);
  const socket = (): FakeLinkSocket => {
    const last = w.net.sockets.filter((each) => each.path === path).at(-1);
    if (last === undefined) throw new Error(`nobody connected to ${driver}`);
    return last;
  };
  return {
    socket,
    requests: () => envelopes(socket()).filter(isRequest),
    event(changed, value, order) {
      const to = at(changed, driver);
      const event: Event = {
        v: 1,
        from: parseAddress(to).driverId,
        address: to,
        seq: seq(order),
        value,
      };
      socket().receive(frameOf(event));
    },
  };
}
