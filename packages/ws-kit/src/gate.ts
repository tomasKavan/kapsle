import type { ResponseError, Value, WireRequest } from '@kapsle/client';
import {
  address,
  driverId,
  reservedTails,
  tail,
  type Address,
  type Logger,
  type MessagingHandle,
} from '@kapsle/module-sdk';

import { isForbidden, type DriverTable } from './driver-table.js';
import { filterIntrospection } from './filter-introspection.js';
import { followDriver, type FollowedDriver } from './follow-driver.js';
import { isMembers } from './members-of-value.js';
import { stripActors } from './strip-actors.js';

/** What of a client's request may reach a driver (33 §5). */
export interface Gate {
  prepare(sent: WireRequest): Prepared;
  /** Ends every subscription of the gate. */
  stop(): void;
}

export interface Prepared {
  /** `sent` with every `actor` member removed from a CALL payload (33 §5). */
  readonly msg: WireRequest;
  /** The checks of 33 §5 on what is relayed, after the hooks. */
  check(msg: WireRequest): Checked;
}

export type Checked =
  | {
      readonly ok: true;
      readonly address: Address;
      /** What of an ok body the client may see. */
      filter(body: Value): Value;
    }
  | { readonly ok: false; readonly error: ResponseError };

/** Never relayed: a call would land in the api's own namespace (29 §6). */
const KV = driverId('kv');

/** The reserved tails a client reaches, and how (33 §5). */
// TODO(#317): SUBSCRIBE of these, `$getCallProgress.<id>`
const RESERVED = new Map<string, WireRequest['method']>([
  [reservedTails.introspect, 'GET'],
  [reservedTails.unreachable, 'GET'],
  [reservedTails.health, 'GET'],
  [reservedTails.refs, 'CALL'],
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

  /** `links()` is live: a link comes, goes or turns private on a running api. */
  const sync = (): void => {
    const linked = new Set(
      messaging
        .links()
        .filter((link) => link.private !== true && link.driver !== KV)
        .map((link) => link.driver),
    );
    for (const [id, followed] of drivers) {
      if (linked.has(driverId(id))) continue;
      drivers.delete(id);
      followed.stop();
    }
    for (const id of linked) {
      if (!drivers.has(id)) drivers.set(id, followDriver(messaging, id, log));
    }
  };
  const offLink = messaging.onLink(sync);
  sync();

  const check = (msg: WireRequest, before: ReadonlyMap<string, DriverTable>): Checked => {
    const { method } = msg;
    const target = split(msg.address);
    // TODO(#317): the api's own addresses, `$links` first
    if (target === undefined) return unknown(msg.address);
    const followed = drivers.get(target.driver);
    if (followed === undefined || followed.ignored()) return unknown(msg.address);
    // TODO(#317): subscriptions
    if (method === 'SUBSCRIBE' || method === 'UNSUBSCRIBE') return unknown(msg.address);
    const reserved = target.tail.startsWith('$');
    if (reserved && RESERVED.get(target.tail) !== method) return unknown(msg.address);
    const table = followed.table();
    if (table === undefined) {
      return refused('not-ready', `no introspection of ${target.driver} yet`);
    }

    const relayed = (filter: (body: Value) => Value): Checked =>
      hasOptions(msg)
        ? refused('bad-payload', 'a CALL takes no options')
        : { ok: true, address: address(driverId(target.driver), tail(target.tail)), filter };
    const asIs = (body: Value): Value => body;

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
      return { msg: withoutActors(sent, before), check: (msg) => check(msg, before) };
    },
    stop() {
      offLink();
      for (const followed of drivers.values()) followed.stop();
      drivers.clear();
    },
  };
}
