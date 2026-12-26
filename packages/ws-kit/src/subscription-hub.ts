import {
  covers,
  type ApiAddress,
  type Value,
  type WireError,
  type WireEvent,
} from '@kapsle/client';
import {
  address,
  deadlineFrom,
  isDriverKitIntrospection,
  millis,
  parseAddress,
  reservedTails,
  tail,
  type Address,
  type Clock,
  type DriverId,
  type Event,
  type Logger,
  type MessagingHandle,
  type Request,
} from '@kapsle/module-sdk';

import { DriverTable, isForbidden } from './driver-table.js';
import { filterIntrospection } from './filter-introspection.js';
import type { ExtensionAnswer } from './ask-extension.js';
import type { Gate, GateWatcher, Target } from './gate.js';
import type { HostedExtension } from './hosted-extension.js';
import { internalError } from './internal-error.js';
import { introspectFor } from './introspect-hooks.js';
import type { Session } from './session.js';
import { Subscriber } from './subscriber.js';

export interface SubscriptionHubOptions {
  readonly gate: Gate;
  readonly messaging: MessagingHandle;
  readonly clock: Clock;
  readonly log: Logger;
  readonly extensions: readonly HostedExtension[];
  readonly maxSubscriptions: number;
  readonly defaultTimeoutMs: number;
}

/** A `SUBSCRIBE` that is accepted and whose response is not written yet. */
export interface Reservation {
  /** Registers the session and reads the current value; call it once the `ok` is written. */
  activate(): void;
  /** The response became an error. */
  cancel(): void;
}

/** What a session subscribes: what the gate lets through, or an extension's own address. */
export type HubTarget =
  | Target
  | {
      readonly kind: 'api';
      readonly address: string;
      /** The current value for the subscribing session; absent: there is none. */
      readonly read?: () => Promise<ExtensionAnswer>;
    };

/** A read of an extension's address that is not answered yet. */
interface PendingRead {
  readonly subscriber: Subscriber;
  readonly key: string;
  /** A newer value was published to the session since. */
  stale: boolean;
}

/** One `subscribe` of an extension (33 §7). */
export interface Listener {
  readonly address: Address;
  /** Through a private link: forbidden fields included, and no gate. */
  readonly private: boolean;
  tell(event: WireEvent): void;
}

type Member = Subscriber | Listener;

/**
 * One internal subscription and who shares it: the sessions, each with the address it asked for,
 * and the extensions.
 */
interface Entry {
  readonly key: string;
  readonly target: HubTarget;
  readonly sessions: Map<Subscriber, string>;
  readonly listeners: Set<Listener>;
}

type DriverTarget = Extract<Target, { kind: 'driver' }>;

const LINKS = '$links';

/** The one event of a subscription to an address clients do not reach (33 §7). */
function unreachableEvent(at: string): WireEvent {
  return { address: at, error: { kind: 'unknown-address', detail: `nothing is at ${at}` } };
}

/** One internal subscription per address, fanned out to sessions and extensions (33 §6, §7). */
export class SubscriptionHub implements GateWatcher {
  private readonly entries = new Map<string, Entry>();
  /** Counts the driver events, to tell whether one arrived after a read was sent. */
  private tick = 0;
  private readonly lastEvent = new Map<string, number>();
  private links: string;
  private linksSeq = 1;
  /** The api's own counter, as of `$links` (33 §4). */
  private publishSeq = 0;
  private readonly pending = new Set<PendingRead>();

  constructor(private readonly options: SubscriptionHubOptions) {
    this.links = JSON.stringify(options.gate.links());
  }

  /**
   * @param name - the address the client asked for; `target` is where it leads
   * @param readOptions - of the api's read, such as `since` of `$introspect`
   */
  reserve(
    subscriber: Subscriber,
    name: string,
    target: HubTarget,
    readOptions?: Request['options'],
  ): Reservation | WireError {
    const key = target.kind === 'links' ? LINKS : target.address;
    const had = subscriber.held.has(name);
    if (!subscriber.closed && !had) {
      if (subscriber.held.size >= this.options.maxSubscriptions) {
        return { kind: 'ws', code: 'too-many-subscriptions' };
      }
      subscriber.held.set(name, key);
    }
    return {
      activate: () => {
        if (subscriber.closed || subscriber.held.get(name) !== key) return;
        const entry = this.entry(key, target);
        entry.sessions.set(subscriber, name);
        if (target.kind !== 'api') this.read(entry, subscriber, readOptions);
        else if (target.read !== undefined) void this.readOwn(entry, subscriber, target.read);
      },
      cancel: () => {
        if (!had) this.leave(subscriber, name);
      },
    };
  }

  /**
   * A subscription of an extension, which shares the sessions' (33 §7). An address it does not
   * reach gets one `unknown-address`. Returns what ends it.
   */
  listen(listener: Listener): () => void {
    const target = this.targetOf(listener);
    let left = false;
    if (target === undefined) {
      queueMicrotask(() => {
        if (!left) listener.tell(unreachableEvent(listener.address));
      });
    } else {
      const entry = this.entry(target.address, target);
      entry.listeners.add(listener);
      if (listener.private) void this.readPrivate(entry, target, [listener]);
      else this.read(entry, listener);
    }
    return () => {
      left = true;
      const entry = this.entries.get(listener.address);
      if (entry?.listeners.delete(listener) === true) this.endIfUnused(entry);
    };
  }

  /** Every subscription of every extension, at the drain (33 §7). */
  dropListeners(): void {
    for (const entry of [...this.entries.values()]) {
      entry.listeners.clear();
      this.endIfUnused(entry);
    }
  }

  /** A private link that clients do not see is back: nothing else brings its values. */
  privateLinkUp(driver: DriverId): void {
    for (const [entry, target] of this.of(driver)) {
      const listeners = [...entry.listeners].filter((listener) => listener.private);
      if (listeners.length > 0) void this.readPrivate(entry, target, listeners);
    }
  }

  /** To the sessions subscribed to an extension's address, those `to` selects (33 §7). */
  publish(address: ApiAddress, value: Value, to?: (s: Session) => boolean): void {
    const entry = this.entries.get(address);
    if (entry?.target.kind !== 'api') return;
    this.publishSeq += 1;
    for (const [subscriber, name] of entry.sessions) {
      if (to !== undefined && !to(subscriber.session)) continue;
      for (const read of this.pending) {
        if (read.subscriber === subscriber && read.key === entry.key) read.stale = true;
      }
      subscriber.send({ address: name, seq: this.publishSeq, value });
    }
  }

  /** Whether there was such a subscription. */
  unsubscribe(subscriber: Subscriber, name: string): boolean {
    if (!subscriber.held.has(name)) return false;
    this.leave(subscriber, name);
    return true;
  }

  /** The session has ended. */
  remove(subscriber: Subscriber): void {
    subscriber.closed = true;
    for (const name of [...subscriber.held.keys()]) this.leave(subscriber, name);
  }

  introspected(driver: DriverId, event: Event): void {
    this.driverEvent(address(driver, reservedTails.introspect), event);
  }

  /** Ends what vanished from the table; a first table brings every value anew (29 §7). */
  tabled(driver: DriverId, first: boolean): void {
    const table = this.options.gate.table(driver);
    for (const [entry, target] of this.of(driver)) {
      const gone = !target.tail.startsWith('$') && table?.offers(target.tail) === false;
      if (gone) this.revoke(entry);
      // an entry that a private link still holds stays, and is read anew
      if (first && this.entries.get(entry.key) === entry) this.read(entry);
    }
  }

  dropped(driver: DriverId): void {
    for (const [entry] of this.of(driver)) this.revoke(entry);
  }

  linksChanged(): void {
    const links = this.options.gate.links();
    const text = JSON.stringify(links);
    if (text === this.links) return;
    this.links = text;
    this.linksSeq += 1;
    for (const subscriber of this.entries.get(LINKS)?.sessions.keys() ?? []) {
      subscriber.send({ address: LINKS, seq: this.linksSeq, value: this.linksValue() });
    }
  }

  private targetOf(listener: Listener): DriverTarget | undefined {
    if (listener.private) {
      const { driverId: driver, tail: at } = parseAddress(listener.address);
      return { kind: 'driver', driver, tail: at, address: listener.address };
    }
    const msg = { id: '', method: 'SUBSCRIBE', address: listener.address } as const;
    const checked = this.options.gate.prepare(msg).check(msg, new Map());
    return checked.ok && checked.target.kind === 'driver' ? checked.target : undefined;
  }

  private linksValue(): Value {
    return this.options.gate.links().map(({ driver, up }) => ({ driver, up }));
  }

  private of(driver: DriverId): [Entry, DriverTarget][] {
    return [...this.entries.values()].flatMap((entry): [Entry, DriverTarget][] =>
      entry.target.kind === 'driver' && entry.target.driver === driver
        ? [[entry, entry.target]]
        : [],
    );
  }

  private entry(key: string, target: HubTarget): Entry {
    const found = this.entries.get(key);
    if (found !== undefined) return found;
    const entry: Entry = { key, target, sessions: new Map(), listeners: new Set() };
    this.entries.set(key, entry);
    if (this.isOwn(target)) {
      this.options.messaging.subscribe(target.address, (event) => {
        this.driverEvent(key, event);
      });
    }
    return entry;
  }

  private leave(subscriber: Subscriber, name: string): void {
    const key = subscriber.held.get(name);
    if (key === undefined) return;
    subscriber.held.delete(name);
    const entry = this.entries.get(key);
    if (entry === undefined) return;
    entry.sessions.delete(subscriber);
    this.endIfUnused(entry);
  }

  /** Clients do not reach the address any more; a private link still does. */
  private revoke(entry: Entry): void {
    for (const [subscriber, name] of entry.sessions) subscriber.held.delete(name);
    entry.sessions.clear();
    const revoked = [...entry.listeners].filter((listener) => !listener.private);
    for (const listener of revoked) entry.listeners.delete(listener);
    this.endIfUnused(entry);
    for (const listener of revoked) listener.tell(unreachableEvent(listener.address));
  }

  private endIfUnused({ key, target, sessions, listeners }: Entry): void {
    if (sessions.size > 0 || listeners.size > 0 || !this.entries.delete(key)) return;
    this.lastEvent.delete(key);
    if (this.isOwn(target)) this.options.messaging.unsubscribe(target.address);
  }

  /**
   * Whether the hub holds the internal subscription. That of a relayed driver's `$introspect` is
   * the gate's, and `$links` has none.
   */
  private isOwn(target: HubTarget): target is DriverTarget {
    if (target.kind !== 'driver') return false;
    if (target.tail !== reservedTails.introspect) return true;
    return this.options.messaging
      .links()
      .some((link) => link.driver === target.driver && link.private === true);
  }

  /** Whether a client may see the value at this tail now; fails closed (29 §5). */
  private visible(driver: DriverId, at: string): boolean {
    const table = this.options.gate.table(driver);
    if (table === undefined) return false;
    if (at.startsWith('$')) return true;
    const field = table.field(at);
    return field !== undefined && !isForbidden(field);
  }

  private driverEvent(key: string, event: Event): void {
    const entry = this.entries.get(key);
    if (entry?.target.kind !== 'driver') return;
    const { driver } = entry.target;
    const at = event.address.slice(driver.length + 1);
    const visible = this.visible(driver, at);
    // what nobody may see supersedes no read
    if (!visible && ![...entry.listeners].some((listener) => listener.private)) return;
    this.tick += 1;
    this.lastEvent.set(event.address, this.tick);
    const { seq, value } = event;
    for (const listener of entry.listeners) {
      if (listener.private || visible) {
        this.tell(listener, driver, at, { address: event.address, seq, value });
      }
    }
    if (!visible) return;
    for (const [subscriber, name] of entry.sessions) {
      if (this.sender(subscriber, driver, at) !== key) continue;
      this.deliver(subscriber, driver, at, {
        address: name === key ? event.address : name,
        seq,
        value,
      });
    }
  }

  /**
   * The one of a session's subscriptions that sends an event: the first that covers it, so that
   * overlapping ones send it once (05 §7.1).
   */
  private sender(subscriber: Subscriber, driver: DriverId, at: string): string | undefined {
    for (const key of subscriber.held.values()) {
      const entry = this.entries.get(key);
      if (entry?.target.kind !== 'driver' || !entry.sessions.has(subscriber)) continue;
      if (entry.target.driver === driver && covers(entry.target.tail, at)) return key;
    }
    return undefined;
  }

  /** An extension gets an introspection without forbidden fields, and runs no hook (33 §7). */
  private tell(listener: Listener, driver: DriverId, at: string, event: WireEvent): void {
    if (listener.private || at !== reservedTails.introspect || event.value === undefined) {
      listener.tell(event);
      return;
    }
    const table = this.options.gate.table(driver);
    if (table !== undefined) {
      listener.tell({ ...event, value: filterIntrospection(event.value, table) });
    }
  }

  private deliver(subscriber: Subscriber, driver: DriverId, at: string, event: WireEvent): void {
    if (at !== reservedTails.introspect || event.value === undefined) {
      subscriber.send(event);
      return;
    }
    const table = this.options.gate.table(driver);
    if (table === undefined) return;
    let value: Value;
    try {
      const filtered = filterIntrospection(event.value, table);
      value = introspectFor(this.options.extensions, subscriber.session, driver, filtered);
    } catch (error) {
      this.options.log.error('an introspect hook failed', error, { address: event.address });
      return;
    }
    subscriber.send({ ...event, value });
  }

  /**
   * The api's own read: events without `seq` (33 §6.2).
   *
   * @param only - who just subscribed; absent: all of the subscription's
   */
  private read(entry: Entry, only?: Member, readOptions?: Request['options']): void {
    const { target } = entry;
    if (target.kind === 'api') return;
    if (target.kind === 'links') {
      const to = only instanceof Subscriber ? [only] : entry.sessions.keys();
      for (const subscriber of to) {
        subscriber.send({ address: LINKS, value: this.linksValue() });
      }
      return;
    }
    if (only === undefined) {
      const listeners = [...entry.listeners].filter((listener) => listener.private);
      if (listeners.length > 0) void this.readPrivate(entry, target, listeners);
    }
    const table = this.options.gate.table(target.driver);
    // nothing is read while the driver is gone; its first table brings the read
    if (table === undefined || !this.options.gate.isUp(target.driver)) return;
    const tails = target.tail.startsWith('$') ? [target.tail] : table.covered(target.tail);
    const isFor = (member: Member): boolean =>
      only === undefined ? member instanceof Subscriber || !member.private : member === only;
    for (const at of tails) void this.readOne(entry, target.driver, at, isFor, readOptions);
  }

  /** The read for a private link, whose driver the api may not follow. */
  private async readPrivate(
    entry: Entry,
    target: DriverTarget,
    listeners: readonly Listener[],
  ): Promise<void> {
    const { messaging, gate } = this.options;
    const { driver, tail: at } = target;
    if (!gate.isUp(driver)) return;
    let tails: readonly string[] = [at];
    if (!at.startsWith('$')) {
      // a pattern or a device tail is one read per field, which the introspection names
      const res = await messaging.introspect(driver);
      if (res.ok && isDriverKitIntrospection(res.body)) {
        const table = DriverTable.of(res.body);
        if (table.field(at) === undefined) tails = table.covered(at, true);
      }
    }
    const isFor = (member: Member): boolean =>
      !(member instanceof Subscriber) && listeners.includes(member);
    for (const each of tails) void this.readOne(entry, driver, each, isFor);
  }

  /** The read of an extension's address for the session that just subscribed (33 §7). */
  private async readOwn(
    entry: Entry,
    subscriber: Subscriber,
    read: () => Promise<ExtensionAnswer>,
  ): Promise<void> {
    const pending: PendingRead = { subscriber, key: entry.key, stale: false };
    this.pending.add(pending);
    const res = await read();
    this.pending.delete(pending);
    const current = this.entries.get(entry.key) === entry;
    const name = current ? entry.sessions.get(subscriber) : undefined;
    if (name === undefined || pending.stale) return;
    subscriber.send(
      res.ok ? { address: name, value: res.body } : { address: name, error: res.error },
    );
  }

  private async readOne(
    entry: Entry,
    driver: DriverId,
    at: string,
    isFor: (member: Member) => boolean,
    readOptions?: Request['options'],
  ): Promise<void> {
    const { messaging, clock, log, gate, defaultTimeoutMs } = this.options;
    const from = address(driver, tail(at));
    const sentAt = this.tick;
    const deadline = deadlineFrom(clock, millis(defaultTimeoutMs));
    const res = await messaging.get(from, deadline, readOptions);

    // `$links` is the only report of a lost driver (29 §7)
    if (!gate.isUp(driver) || (!res.ok && res.error.kind === 'link-down')) return;
    // older than what a driver's event brought
    if ((this.lastEvent.get(from) ?? 0) > sentAt) return;
    if (this.entries.get(entry.key) !== entry) return;
    const visible = this.visible(driver, at);

    let error: WireError | undefined;
    if (!res.ok) {
      error =
        res.error.kind === 'internal-error'
          ? internalError(log, 'the driver failed', undefined, {
              address: from,
              detail: res.error.detail,
              info: res.error.info,
            })
          : res.error;
    }
    let event: WireEvent;
    if (res.ok) event = { address: from, value: res.body };
    else if (error !== undefined) event = { address: from, error };
    else return;
    for (const listener of entry.listeners) {
      if (isFor(listener) && (listener.private || visible)) this.tell(listener, driver, at, event);
    }
    if (!visible) return;
    for (const [subscriber, name] of entry.sessions) {
      if (!isFor(subscriber)) continue;
      const shown = { ...event, address: name === entry.key ? from : name };
      if (res.ok) this.deliver(subscriber, driver, at, shown);
      else subscriber.send(shown);
    }
  }
}
