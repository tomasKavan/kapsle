// The connecting side of the dispatcher: requests, the want-list and the events (05 §4, §7.1).
import { randomUUID } from 'node:crypto';

import {
  address as toAddress,
  covers,
  deadlineFrom,
  defaultRequestTimeout,
  messageId,
  millis,
  parseAddress,
  remaining,
  reservedTails,
} from '@kapsle/module-sdk';
import type {
  Address,
  ApiId,
  Clock,
  Deadline,
  DriverId,
  Event,
  InstanceKind,
  Logger,
  MessageId,
  MessagingHandle,
  Method,
  Response,
  Value,
} from '@kapsle/module-sdk';

import { failed } from './dispatcher-responses.js';
import { connectLink, type LinkConnector } from './link-connector.js';
import type { LinkEnvelope } from './link-envelope.js';
import type { LinkDeps } from './link-net.js';
import { linkSocketPath } from './link-socket-path.js';
import { pendingAnswer, type PendingAnswer } from './pending-answer.js';
import { createRepeatCounter } from './repeat-counter.js';

// Like the backoff of a reconnect, not designed (05 §11).
const FIRST_DELAY_MS = 100;
const MAX_DELAY_MS = 5_000;

/** What an instance's messaging does with the drivers it is linked to. */
export interface LinkClient extends Pick<
  MessagingHandle,
  | 'get'
  | 'set'
  | 'call'
  | 'withClient'
  | 'introspect'
  | 'subscribe'
  | 'unsubscribe'
  | 'listSubscriptions'
  | 'links'
  | 'onLink'
> {
  /** Ends every retry and wait, and closes the links. */
  close(): void;
  /** As `close`, but `onLink` hears of each link that was up, and `connect` may follow. */
  disconnect(): void;
  /** Connects the links again after `disconnect`; does nothing without one. */
  connect(): void;
  /**
   * Replaces the declared links: closes the dropped ones and connects the new ones, or leaves that
   * to `connect` after a `disconnect`. A kept link is not touched.
   */
  setLinks(drivers: readonly DriverId[]): void;
  /**
   * Replaces the list of private links, which may name a driver with no link yet. `onLink` fires
   * with the current `up` for each link whose `private` changes (05 §4).
   */
  setPrivateLinks(drivers: readonly DriverId[]): void;
}

export interface LinkClientOptions {
  readonly instanceId: DriverId | ApiId;
  readonly instanceType: InstanceKind;
  readonly runtimeDir: string;
  readonly links: readonly DriverId[];
  readonly clock: Clock;
  readonly log: Logger;
}

/** One declared link. */
interface Link {
  readonly connector: LinkConnector;
  up: boolean;
  /** Aborted when the connection drops; a new one for each connection. */
  lost: AbortController;
  /** The requests of this connection that have no answer yet. */
  readonly pending: Map<MessageId, PendingAnswer>;
}

interface Wanted {
  readonly onEvent: (event: Event) => void;
}

interface Extra {
  readonly payload?: Value | undefined;
  readonly options?: Readonly<Record<string, Value>> | undefined;
  readonly deadline?: Deadline | undefined;
  readonly id?: MessageId;
  /** Sent as `origin.client`. */
  readonly client?: string | undefined;
}

export function createLinkClient(options: LinkClientOptions, deps: LinkDeps = {}): LinkClient {
  const { instanceId, instanceType, clock, log } = options;
  const links = new Map<DriverId, Link>();
  /** The want-list: kept for the life of the instance, link or no link (05 §7.1). */
  const wanted = new Map<Address, Wanted>();
  const listeners = new Set<(driver: DriverId, up: boolean) => void>();
  const failures = createRepeatCounter();
  let declared = new Set(options.links);
  let privateLinks = new Set<DriverId>();

  const request = (method: Method, to: Address, extra: Extra = {}): Promise<Response> => {
    const { driverId, tail } = parseAddress(to);
    const id = extra.id ?? messageId(randomUUID());
    const refuse = (kind: Parameters<typeof failed>[1], detail: string): Promise<Response> =>
      Promise.resolve(failed(id, kind, detail));
    if (
      extra.options?.['since'] !== undefined &&
      !(method === 'GET' && tail === reservedTails.introspect)
    ) {
      return refuse('bad-payload', 'since is valid only on GET $introspect');
    }
    const link = links.get(driverId);
    if (link === undefined) return refuse('unknown-address', `no link to ${driverId}`);
    if (!link.up) return refuse('link-down', 'the link is down');
    const deadline = extra.deadline ?? deadlineFrom(clock, defaultRequestTimeout);
    const left = remaining(clock, deadline);
    if (left === 0) return refuse('deadline-exceeded', 'the deadline has passed');
    const answer = pendingAnswer(clock, deadline, () =>
      failed(id, 'deadline-exceeded', 'no answer in time'),
    );
    link.pending.set(id, answer);
    link.connector.send({
      v: 1,
      id,
      address: to,
      method,
      ...(extra.payload === undefined ? {} : { payload: extra.payload }),
      ...(extra.options === undefined ? {} : { options: extra.options }),
      // The time left, not a point on this clock (07 §6.3).
      deadline: left,
      origin: {
        instanceId,
        instanceType,
        ...(extra.client === undefined ? {} : { client: extra.client }),
      },
    });
    return answer.response.finally(() => link.pending.delete(id));
  };

  /** Runs what the module gave; its throw must not break the receiver. */
  const guard = (what: string, run: () => void): void => {
    try {
      run();
    } catch (error) {
      const count = failures(what);
      if (count !== undefined) log.error('messaging callback failed', error, { what, count });
    }
  };

  const sendSubscribe = async (link: Link, to: Address, entry: Wanted): Promise<void> => {
    const { lost } = link;
    // A call, so the compiler does not take the answer from before an `await`.
    const stale = (): boolean => lost.signal.aborted || wanted.get(to) !== entry;
    // A `not-ready` answer is retried for as long as the connection and the entry last.
    for (let delay = FIRST_DELAY_MS; !stale(); delay = Math.min(delay * 2, MAX_DELAY_MS)) {
      const res = await request('SUBSCRIBE', to);
      if (res.ok || stale()) return;
      const { kind, detail } = res.error;
      // The next connection replays it.
      if (kind === 'link-down') return;
      if (kind !== 'not-ready') {
        log.warn('subscription refused', { address: to, kind, detail });
        return;
      }
      // Rejects only when the connection goes, and then nothing is left to do.
      await clock.sleep(millis(delay), lost.signal).catch((reason: unknown) => {
        if (!lost.signal.aborted) throw reason;
      });
    }
  };

  const sendUnsubscribe = async (to: Address): Promise<void> => {
    const res = await request('UNSUBSCRIBE', to);
    if (res.ok) return;
    const { kind, detail } = res.error;
    // In each of these the driver holds no such subscription.
    if (kind === 'not-subscribed' || kind === 'not-ready' || kind === 'link-down') return;
    log.warn('unsubscribe refused', { address: to, kind, detail });
  };

  const linkChanged = (driver: DriverId, up: boolean): void => {
    for (const listener of listeners) {
      guard('onLink', () => {
        listener(driver, up);
      });
    }
  };

  const dropPending = (link: Link): void => {
    link.lost.abort();
    for (const [id, answer] of link.pending) {
      answer.finish(failed(id, 'link-down', 'the link dropped'));
    }
    link.pending.clear();
  };

  const receive = (driver: DriverId, link: Link, envelope: LinkEnvelope): void => {
    // Nothing asks the connecting side.
    if ('method' in envelope) return;
    if ('re' in envelope) {
      link.pending.get(envelope.re)?.finish(envelope);
      return;
    }
    const { driverId, tail } = parseAddress(envelope.address);
    if (driverId !== driver) return;
    for (const [to, entry] of [...wanted]) {
      const own = parseAddress(to);
      if (own.driverId !== driver || !covers(own.tail, tail)) continue;
      guard(to, () => {
        entry.onEvent(envelope);
      });
    }
  };

  const connect = (driver: DriverId): void => {
    const connector = connectLink(
      {
        path: linkSocketPath(options.runtimeDir, driver),
        hello: { v: 1, instanceId, instanceType },
        clock,
        log,
        onUp() {
          link.up = true;
          link.lost = new AbortController();
          // Replayed first, so `onLink` sees the subscriptions in place (05 §4).
          for (const [to, entry] of wanted) {
            if (parseAddress(to).driverId === driver) {
              void sendSubscribe(link, to, entry);
            }
          }
          linkChanged(driver, true);
        },
        onDown() {
          link.up = false;
          dropPending(link);
          linkChanged(driver, false);
        },
        onEnvelope(envelope) {
          receive(driver, link, envelope);
        },
      },
      deps,
    );
    const link: Link = { connector, up: false, lost: new AbortController(), pending: new Map() };
    links.set(driver, link);
  };

  let connected = false;
  const connectAll = (): void => {
    if (connected) return;
    connected = true;
    for (const driver of declared) connect(driver);
  };
  const closeLink = (link: Link): void => {
    link.up = false;
    link.connector.close();
    dropPending(link);
  };
  /** Closes every link; returns the drivers whose link was up. */
  const closeAll = (): DriverId[] => {
    connected = false;
    const lost: DriverId[] = [];
    for (const [driver, link] of links) {
      if (link.up) lost.push(driver);
      closeLink(link);
    }
    return lost;
  };
  connectAll();

  /** The requests of the module itself, or of its end client `client`. */
  const requestsOf = (client?: string): Pick<LinkClient, 'get' | 'set' | 'call'> => ({
    get: (to, deadline, given) => request('GET', to, { deadline, options: given, client }),
    set: (to, payload, deadline, given) =>
      request('SET', to, { payload, deadline, options: given, client }),
    call(to, payload, deadline) {
      const id = messageId(randomUUID());
      const response = request('CALL', to, { id, payload, deadline, client });
      const progress = toAddress(parseAddress(to).driverId, reservedTails.getCallProgress(id));
      return {
        id,
        then: (onfulfilled, onrejected) => response.then(onfulfilled, onrejected),
        getProgress: () => request('GET', progress, { client }),
      };
    },
  });

  return {
    ...requestsOf(),
    withClient: requestsOf,
    introspect: (driver, since) =>
      request('GET', toAddress(driver, reservedTails.introspect), {
        options: since === undefined ? undefined : { since },
      }),
    subscribe(to, onEvent) {
      const entry = { onEvent };
      wanted.set(to, entry);
      const link = links.get(parseAddress(to).driverId);
      if (link === undefined) log.warn('subscription on a driver with no link', { address: to });
      else if (link.up) void sendSubscribe(link, to, entry);
    },
    unsubscribe(to) {
      if (!wanted.delete(to)) return;
      if (links.get(parseAddress(to).driverId)?.up === true) void sendUnsubscribe(to);
    },
    listSubscriptions: () => [...wanted.keys()],
    links: () =>
      [...links].map(([driver, { up }]) => ({
        driver,
        up,
        ...(privateLinks.has(driver) ? { private: true as const } : {}),
      })),
    onLink(onChange) {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    close() {
      closeAll();
    },
    disconnect() {
      for (const driver of closeAll()) linkChanged(driver, false);
    },
    connect: connectAll,
    setLinks(drivers) {
      declared = new Set(drivers);
      for (const [driver, link] of links) {
        if (declared.has(driver)) continue;
        links.delete(driver);
        closeLink(link);
        // Also for a link that was down: it is gone from `links()` (05 §4).
        linkChanged(driver, false);
      }
      if (!connected) return;
      for (const driver of declared) {
        if (!links.has(driver)) connect(driver);
      }
    },
    setPrivateLinks(drivers) {
      const before = privateLinks;
      privateLinks = new Set(drivers);
      for (const [driver, { up }] of links) {
        if (before.has(driver) !== privateLinks.has(driver)) linkChanged(driver, up);
      }
    },
  };
}
