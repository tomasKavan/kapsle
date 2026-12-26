import type { ResponseError, Value, WireRequest } from '@kapsle/client';
import {
  address,
  driverId,
  reservedTails,
  tail,
  type Address,
  type DriverId,
  type Event,
  type Logger,
  type MessagingHandle,
  type Tail,
} from '@kapsle/module-sdk';

import { CALL_PROGRESS, type CallsInFlight } from './calls-in-flight.js';
import { isForbidden, type DriverTable } from './driver-table.js';
import { filterIntrospection } from './filter-introspection.js';
import { followDriver, type FollowedDriver } from './follow-driver.js';
import { isMembers } from './members-of-value.js';
import { stripActors } from './strip-actors.js';

/** What of a client's request may reach a driver (33 §5). */
export interface Gate {
  prepare(sent: WireRequest): Prepared;
  /** The drivers clients reach now, as `$links` lists them (33 §4). */
  links(): readonly { readonly driver: DriverId; readonly up: boolean }[];
  isUp(driver: DriverId): boolean;
  /** The api's copy of the driver's table; absent until its introspection came. */
  table(driver: DriverId): DriverTable | undefined;
  /** The one listener of what changes. */
  watch(watcher: GateWatcher): void;
  /** Ends every subscription of the gate. */
  stop(): void;
}

export interface GateWatcher {
  /** An event of the api's `$introspect` subscription to `driver`. */
  introspected(driver: DriverId, event: Event): void;
  /** The table of `driver` is new or changed; `first` when there was none. */
  tabled(driver: DriverId, first: boolean): void;
  /** The driver is not relayed any more. */
  dropped(driver: DriverId): void;
  linksChanged(): void;
}

export interface Prepared {
  /** `sent` with every `actor` member removed from a CALL payload (33 §5). */
  readonly msg: WireRequest;
  /**
   * The checks of 33 §5 on what is relayed, after the hooks.
   *
   * @param calls - those of the session, whose progress it may follow
   */
  check(msg: WireRequest, calls: CallsInFlight): Checked;
}

/** Where a relayed request leads. */
export type Target =
  | { readonly kind: 'links' }
  | {
      readonly kind: 'driver';
      readonly driver: DriverId;
      readonly tail: Tail;
      readonly address: Address;
    };

export type Checked =
  | {
      readonly ok: true;
      readonly target: Target;
      /** What of an ok body the client may see. */
      filter(body: Value): Value;
    }
  | { readonly ok: false; readonly error: ResponseError };

/** Never relayed: a call would land in the api's own namespace (29 §6). */
const KV = driverId('kv');

/** The reserved tails a client reaches, and how (33 §5). */
const WATCHED: readonly WireRequest['method'][] = ['GET', 'SUBSCRIBE', 'UNSUBSCRIBE'];
const RESERVED = new Map<string, readonly WireRequest['method'][]>([
  [reservedTails.introspect, WATCHED],
  [reservedTails.unreachable, WATCHED],
  [reservedTails.health, WATCHED],
  [reservedTails.refs, ['CALL']],
]);

const refused = (
  kind: 'unknown-address' | 'not-ready' | 'bad-payload',
  detail: string,
): Checked => ({
  ok: false,
  error: { kind, detail },
});

/** One answer for all that is not there for a client, so that nothing tells them apart. */
const unknown = (at: string): Checked => refused('unknown-address', `nothing is at ${at}`);

const asIs = (body: Value): Value => body;

/** The driver and the tail of an address; an api address has neither (33 §4). */
function split(at: string): { readonly driver: string; readonly tail: string } | undefined {
  const colon = at.indexOf(':');
  return colon < 0 ? undefined : { driver: at.slice(0, colon), tail: at.slice(colon + 1) };
}

/** A `CALL` takes no option, and messaging would lose one silently (33 §5). */
const hasOptions = (msg: WireRequest): boolean =>
  msg.method === 'CALL' && Object.keys(msg.options ?? {}).length > 0;

/** `body` of a `returnFields` answer without the forbidden fields of the device. */
function cutRecord(body: Value, hidden: readonly string[]): Value {
  if (!isMembers(body)) return body;
  return Object.fromEntries(Object.entries(body).filter(([key]) => !hidden.includes(key)));
}

/** Follows the introspection of every relayed link, from now on. */
export function createGate(options: {
  readonly messaging: MessagingHandle;
  readonly log: Logger;
}): Gate {
  const { messaging, log } = options;
  const drivers = new Map<string, FollowedDriver>();
  let watcher: GateWatcher | undefined;
  /** The links that were lost and are not back yet. */
  const down = new Set<DriverId>(
    messaging.links().flatMap((link) => (link.up ? [] : [link.driver])),
  );

  const follow = (id: DriverId, ignored?: boolean): FollowedDriver =>
    followDriver(
      messaging,
      id,
      log,
      {
        introspected: (event) => watcher?.introspected(id, event),
        tabled: (first) => watcher?.tabled(id, first),
        ignored: () => {
          watcher?.dropped(id);
          watcher?.linksChanged();
        },
        relayedAgain: () => watcher?.linksChanged(),
      },
      ignored,
    );

  /** `links()` is live: a link comes, goes or turns private on a running api. */
  const sync = (): void => {
    const linked = new Set(
      messaging
        .links()
        .filter((link) => link.private !== true && link.driver !== KV)
        .map((link) => link.driver),
    );
    for (const [id, followed] of drivers) {
      const driver = driverId(id);
      if (linked.has(driver)) continue;
      drivers.delete(id);
      followed.stop();
      watcher?.dropped(driver);
    }
    for (const id of linked) {
      if (!drivers.has(id)) drivers.set(id, follow(id));
    }
  };
  const offLink = messaging.onLink((driver, up) => {
    if (!up) down.add(driver);
    sync();
    const followed = drivers.get(driver);
    // its table is kept; with no `$introspect` in the want-list, the replay of the others brings no
    // value before the driver is followed anew
    if (!up) followed?.stop();
    // a driver that comes back is followed anew: its table may be another one (29 §7)
    if (up && down.delete(driver) && followed !== undefined) {
      followed.stop();
      drivers.set(driver, follow(driver, followed.ignored()));
    }
    watcher?.linksChanged();
  });
  sync();

  const check = (
    msg: WireRequest,
    before: ReadonlyMap<string, DriverTable>,
    calls: CallsInFlight,
  ): Checked => {
    const { method } = msg;
    if (msg.address === '$links' && WATCHED.includes(method)) {
      return { ok: true, target: { kind: 'links' }, filter: asIs };
    }
    const target = split(msg.address);
    if (target === undefined) return unknown(msg.address);
    const followed = drivers.get(target.driver);
    if (followed === undefined || followed.ignored()) return unknown(msg.address);
    const driver = driverId(target.driver);
    const leadsTo = (at: Tail, filter: (body: Value) => Value): Checked => ({
      ok: true,
      target: { kind: 'driver', driver, tail: at, address: address(driver, at) },
      filter,
    });
    // the client's id in the tail, the internal one behind it (33 §5)
    if (target.tail.startsWith(CALL_PROGRESS)) {
      const call = calls.get(target.tail.slice(CALL_PROGRESS.length));
      return call?.driver === driver && WATCHED.includes(method)
        ? leadsTo(reservedTails.getCallProgress(call.id), asIs)
        : unknown(msg.address);
    }
    const reserved = target.tail.startsWith('$');
    if (reserved && RESERVED.get(target.tail)?.includes(method) !== true) {
      return unknown(msg.address);
    }
    const table = followed.table();
    const accepted = (filter: (body: Value) => Value): Checked =>
      leadsTo(tail(target.tail), filter);
    if (method === 'SUBSCRIBE' || method === 'UNSUBSCRIBE') {
      // accepted without a table: the table ends it later, and nothing goes out before
      return reserved || table === undefined || table.offers(target.tail)
        ? accepted(asIs)
        : unknown(msg.address);
    }
    if (table === undefined) {
      return refused('not-ready', `no introspection of ${target.driver} yet`);
    }

    const relayed = (filter: (body: Value) => Value): Checked =>
      hasOptions(msg) ? refused('bad-payload', 'a CALL takes no options') : accepted(filter);

    if (reserved) {
      return relayed(
        target.tail === reservedTails.introspect
          ? (body) => filterIntrospection(body, table)
          : asIs,
      );
    }

    const field = table.field(target.tail);
    if (field !== undefined && isForbidden(field)) return unknown(msg.address);
    if (method === 'CALL') {
      const known = before.get(target.driver);
      if (known === undefined) {
        return refused('not-ready', `no introspection of ${target.driver} yet`);
      }
      return known.field(target.tail) === undefined || field === undefined
        ? unknown(msg.address)
        : relayed(asIs);
    }

    const returnFields = msg.options?.['returnFields'];
    // `returnFields` asks a device, which needs no field at its own tail (09 §3.7)
    const device = returnFields === undefined ? undefined : table.device(target.tail);
    // fail closed: what the api's copy lacks may be a field bound just now, and forbidden
    if (field === undefined && device === undefined) return unknown(msg.address);
    if (returnFields === undefined) return relayed(asIs);
    const hidden = Object.entries(device?.fields ?? {})
      .filter(([, entry]) => isForbidden(entry))
      .map(([key]) => key);
    if (Array.isArray(returnFields) && hidden.some((key) => returnFields.includes(key))) {
      return unknown(msg.address);
    }
    return relayed((body) => cutRecord(body, hidden));
  };

  /** A `CALL` without the `actor` members its argument schema marks. */
  const withoutActors = (
    sent: WireRequest,
    before: ReadonlyMap<string, DriverTable>,
  ): WireRequest => {
    if (sent.method !== 'CALL' || sent.payload === undefined) return sent;
    const target = split(sent.address);
    if (target === undefined) return sent;
    const schema = before.get(target.driver)?.field(target.tail)?.argsSchema;
    return schema === undefined ? sent : { ...sent, payload: stripActors(schema, sent.payload) };
  };

  return {
    prepare(sent) {
      // the tables as they are before the hooks, which may take a while (33 §5)
      const before = new Map<string, DriverTable>();
      for (const [id, followed] of drivers) {
        const table = followed.table();
        if (table !== undefined) before.set(id, table);
      }
      return { msg: withoutActors(sent, before), check: (msg, calls) => check(msg, before, calls) };
    },
    links: () =>
      messaging
        .links()
        .filter((link) => drivers.get(link.driver)?.ignored() === false)
        .map(({ driver, up }) => ({ driver, up })),
    isUp: (driver) => messaging.links().some((link) => link.driver === driver && link.up),
    table: (driver) => drivers.get(driver)?.table(),
    watch: (listener) => {
      watcher = listener;
    },
    stop() {
      offLink();
      for (const followed of drivers.values()) followed.stop();
      drivers.clear();
    },
  };
}
