import { covers, type Value, type WireError, type WireEvent } from '@kapsle/client';
import {
  address,
  deadlineFrom,
  millis,
  reservedTails,
  tail,
  type Clock,
  type DriverId,
  type Event,
  type Logger,
  type MessagingHandle,
  type Request,
} from '@kapsle/module-sdk';

import { isForbidden } from './driver-table.js';
import { filterIntrospection } from './filter-introspection.js';
import type { Gate, GateWatcher, Target } from './gate.js';
import type { HostedExtension } from './hosted-extension.js';
import { internalError } from './internal-error.js';
import { introspectFor } from './introspect-hooks.js';
import type { Subscriber } from './subscriber.js';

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

/** One internal subscription and the sessions that share it, each with the address it asked for. */
interface Entry {
  readonly key: string;
  readonly target: Target;
  readonly sessions: Map<Subscriber, string>;
}

type DriverTarget = Extract<Target, { kind: 'driver' }>;

const LINKS = '$links';

/** The api's own `$introspect` subscription is shared, and `$links` has none. */
function isOwn(target: Target): target is DriverTarget {
  return target.kind === 'driver' && target.tail !== reservedTails.introspect;
}

/** One internal subscription per address, fanned out to the sessions (33 §6). */
export class SubscriptionHub implements GateWatcher {
  private readonly entries = new Map<string, Entry>();
  /** Counts the driver events, to tell whether one arrived after a read was sent. */
  private tick = 0;
  private readonly lastEvent = new Map<string, number>();
  private links: string;
  private linksSeq = 1;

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
    target: Target,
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
        const entry = this.join(subscriber, name, key, target);
        this.read(entry, subscriber, readOptions);
      },
      cancel: () => {
        if (!had) this.leave(subscriber, name);
      },
    };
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
      if (!target.tail.startsWith('$') && table?.offers(target.tail) === false) this.end(entry);
      else if (first) this.read(entry);
    }
  }

  dropped(driver: DriverId): void {
    for (const [entry] of this.of(driver)) this.end(entry);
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

  private join(subscriber: Subscriber, name: string, key: string, target: Target): Entry {
    const found = this.entries.get(key);
    const entry = found ?? { key, target, sessions: new Map<Subscriber, string>() };
    entry.sessions.set(subscriber, name);
    if (found === undefined) {
      this.entries.set(key, entry);
      if (isOwn(target)) {
        this.options.messaging.subscribe(target.address, (event) => {
          this.driverEvent(key, event);
        });
      }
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
    if (entry.sessions.size === 0) this.end(entry);
  }

  private end({ key, target, sessions }: Entry): void {
    for (const [subscriber, name] of sessions) subscriber.held.delete(name);
    sessions.clear();
    this.entries.delete(key);
    this.lastEvent.delete(key);
    if (isOwn(target)) this.options.messaging.unsubscribe(target.address);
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
    if (!this.visible(driver, at)) return;
    this.tick += 1;
    this.lastEvent.set(event.address, this.tick);
    for (const [subscriber, name] of entry.sessions) {
      if (this.sender(subscriber, driver, at) !== key) continue;
      this.deliver(subscriber, driver, at, {
        address: name === key ? event.address : name,
        seq: event.seq,
        value: event.value,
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
   * @param only - the session that just subscribed; absent: all of the subscription's
   */
  private read(entry: Entry, only?: Subscriber, readOptions?: Request['options']): void {
    const { target } = entry;
    if (target.kind === 'links') {
      for (const subscriber of only === undefined ? entry.sessions.keys() : [only]) {
        subscriber.send({ address: LINKS, value: this.linksValue() });
      }
      return;
    }
    const table = this.options.gate.table(target.driver);
    // nothing is read while the driver is gone; its first table brings the read
    if (table === undefined || !this.options.gate.isUp(target.driver)) return;
    const tails = target.tail.startsWith('$') ? [target.tail] : table.covered(target.tail);
    for (const at of tails) void this.readOne(entry, target.driver, at, only, readOptions);
  }

  private async readOne(
    entry: Entry,
    driver: DriverId,
    at: string,
    only: Subscriber | undefined,
    readOptions: Request['options'],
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
    if (this.entries.get(entry.key) !== entry || !this.visible(driver, at)) return;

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
    for (const [subscriber, name] of entry.sessions) {
      if (only !== undefined && subscriber !== only) continue;
      const shown = name === entry.key ? from : name;
      if (res.ok) this.deliver(subscriber, driver, at, { address: shown, value: res.body });
      else if (error !== undefined) subscriber.send({ address: shown, error });
    }
  }
}
