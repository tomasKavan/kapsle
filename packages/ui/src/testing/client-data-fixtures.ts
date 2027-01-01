/** Clients of the Inspector's own addresses, for the cases of 34 §5 and 34-02-03 §10.1. */
import type { Method, Value, WireError } from '@kapsle/client';
import type { FakeKv } from '@kapsle/module-sdk/testing';
import { z } from 'zod';

import type { InspectorFixture } from './inspector-fixtures.js';

export const USER = '$ext.inspector.user';
export const SHARED = '$ext.inspector.shared';

/** A response without its envelope. */
export type Answer = { readonly body: Value } | { readonly error: WireError };

/** An event without its address and `seq`. */
export type Pushed = { readonly value: Value } | { readonly error: { readonly kind: string } };

/** One session, as a browser tab has it. */
export interface Tab {
  get(address: string): Promise<Answer>;
  set(address: string, value: Value): Promise<Answer>;
  /** Any request; the host has settled when it resolves. */
  request(method: Method, address: string, payload?: Value): Promise<Answer>;
  /** The events at `address`, oldest first. */
  events(address: string): readonly Pushed[];
}

const eventSchema = z.object({
  address: z.string(),
  value: z.custom<Value>().optional(),
  error: z.looseObject({ kind: z.string() }).optional(),
});

/** A session with `auth` as its `state.auth`; absent: there is no auth extension. */
export async function openTab(inspector: InspectorFixture, auth?: Value): Promise<Tab> {
  const client = await inspector.connect(auth);
  const request = async (method: Method, address: string, payload?: Value): Promise<Answer> => {
    const res = await client.request(address, method, payload);
    await inspector.settle();
    return res.ok ? { body: res.body } : { error: res.error };
  };
  return {
    request,
    get: (address) => request('GET', address),
    set: (address, value) => request('SET', address, value),
    events: (address) =>
      client.received.flatMap((frame): Pushed[] => {
        const { data } = eventSchema.safeParse(frame);
        if (data?.address !== address) return [];
        if (data.error !== undefined) return [{ error: data.error }];
        if (data.value === undefined) throw new Error(`an event of ${address} without a value`);
        return [{ value: data.value }];
      }),
  };
}

/** A session of the user with this principal. */
export const openUser = (inspector: InspectorFixture, principal: string): Promise<Tab> =>
  openTab(inspector, { principal, grants: [], level: 'l1' });

/** What is stored, and how often something was written. */
export function written({ data, calls }: FakeKv): {
  readonly data: Readonly<Record<string, Value>>;
  readonly writes: number;
} {
  const writes = calls.filter(({ method }) => ['set', 'delete', 'batch'].includes(method));
  return { data: Object.fromEntries(data), writes: writes.length };
}
