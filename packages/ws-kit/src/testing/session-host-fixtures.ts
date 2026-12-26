import type { Limits, Value } from '@kapsle/client';
import { apiId, millis } from '@kapsle/module-sdk';
import { FakeClock, FakeLogger, FakeMessaging } from '@kapsle/module-sdk/testing';

import { createSessionHost } from '../create-session-host.js';
import type { HostedExtension } from '../hosted-extension.js';
import type { Session } from '../session.js';
import type { SessionHost } from '../session-host.js';
import type { SessionHostOptions } from '../session-host-options.js';
import type { WsExtension } from '../ws-extension.js';
import { FakeWireClient } from './fake-wire-client.js';

export interface Rig {
  readonly host: SessionHost;
  readonly clock: FakeClock;
  readonly log: FakeLogger;
  /** A new connection. */
  connect(): FakeWireClient;
  /** A new connection that has sent its hello, after the host settled. */
  open(extra?: Record<string, Value>): Promise<FakeWireClient>;
  /** Lets everything queued run; no time passes. */
  settle(): Promise<void>;
  advance(ms: number): Promise<void>;
}

/** A clock and the api's messaging on it, made before the host so that links can be set up. */
export interface World {
  readonly clock: FakeClock;
  readonly messaging: FakeMessaging;
}

/** The options of 33 §6.3 a test may set. */
export type Backpressure = Pick<SessionHostOptions, 'highWaterBytes' | 'stallMs'>;

/** A session host on a fake clock, with the extensions under the ids `ext0`, `ext1`, …. */
export function rig(
  extensions: readonly WsExtension[] = [],
  limits?: Partial<Limits>,
  world?: World,
  backpressure?: Backpressure,
): Rig {
  const clock = world?.clock ?? new FakeClock();
  const log = new FakeLogger();
  const host = createSessionHost({
    apiId: apiId('ws'),
    kapsleVersion: '1.2.3',
    messaging: world?.messaging ?? new FakeMessaging(clock),
    extensions: extensions.map((extension, i): HostedExtension => ({
      id: `ext${String(i)}`,
      extension,
    })),
    ...(limits === undefined ? {} : { limits }),
    ...backpressure,
    clock,
    log,
  });
  return drive(host, clock, log);
}

/** A {@link Rig} around a host built on `clock` and `log`. */
export function drive(host: SessionHost, clock: FakeClock, log: FakeLogger): Rig {
  const advance = (ms: number): Promise<void> => clock.advance(millis(ms));
  const settle = (): Promise<void> => advance(0);
  const connect = (): FakeWireClient => new FakeWireClient(host);
  const open = async (extra?: Record<string, Value>): Promise<FakeWireClient> => {
    const client = connect();
    client.hello(extra);
    await settle();
    return client;
  };
  return { host, clock, log, connect, open, settle, advance };
}

/** An extension that keeps the sessions its `onConnection` got. */
export function sessionRecorder(): { extension: WsExtension; sessions: Session[] } {
  const sessions: Session[] = [];
  const extension: WsExtension = {
    onConnection: (session) => {
      sessions.push(session);
      return Promise.resolve();
    },
  };
  return { extension, sessions };
}

/** A promise the test resolves when it wants. */
export function deferred(): { promise: Promise<void>; resolve: () => void } {
  let done: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    done = resolve;
  });
  return { promise, resolve: () => done?.() };
}

export function first<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined) throw new Error('nothing was recorded');
  return item;
}
