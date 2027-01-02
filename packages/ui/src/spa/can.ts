import type { KapsleClient, Value } from '@kapsle/client';
import {
  followIntrospection,
  isDriverKitChange,
  isDriverKitIntrospection,
  reservedTails,
  type IntrospectAnswer,
} from '@kapsle/module-sdk';
import type { InspectorHost } from '@kapsle/ui-sdk';
import { shallowRef, triggerRef } from 'vue';
import { z } from 'zod';

import { EndpointTable } from './endpoint-table.js';

/**
 * What the introspection of the relayed drivers tells about access (34-02-03 §5). It follows
 * `$links` and the `$introspect` of each driver in it.
 */
export interface Access {
  /** Reactive: a render or a `computed` that calls it runs again when the answer may differ. */
  readonly can: InspectorHost['can'];
  /** Reactive too. The ids of the relayed drivers of this type, in the order of `$links`. */
  driversOf(driverTypeName: string): readonly string[];
  stop(): void;
}

const LINKS = '$links';
const links = z.array(z.object({ driver: z.string() }));

const typed = z.object({ type: z.string() });
// `followIntrospection` checks the header, the guards below the rest
const answer = z.custom<IntrospectAnswer>((body) => typed.safeParse(body).success);

/** @param onTable gets `undefined` when the introspection cannot be read */
function followTable(
  client: KapsleClient,
  driver: string,
  onTable: (table: EndpointTable | undefined) => void,
): () => void {
  const address = `${driver}:${reservedTails.introspect}`;
  let table: EndpointTable | undefined;
  return followIntrospection(
    {
      get: async (since) =>
        answer.parse(
          await client.get(address, since === undefined ? undefined : { options: { since } }),
        ),
      watch: (onAnswer) =>
        client.subscribe(address, ({ value }) => {
          const parsed = answer.safeParse(value);
          if (parsed.success) onAnswer(parsed.data);
        }),
      // `followIntrospection` does not ask for it
      watchUnreachable: () => () => undefined,
    },
    (body) => {
      // the guards take a wire value, which the answer came as
      const value = z.custom<Value>().parse(body);
      if (isDriverKitIntrospection(value)) table = EndpointTable.of(value);
      else if (isDriverKitChange(value)) table = table?.with(value);
      else table = undefined;
      onTable(table);
    },
  );
}

interface Followed {
  table: EndpointTable | undefined;
  stop: () => void;
}

export function createAccess(client: KapsleClient): Access {
  /** By driver id. `undefined` until `$links` came. */
  const drivers = shallowRef<Map<string, Followed>>();

  const follow = (driver: string): Followed => {
    const followed: Followed = { table: undefined, stop: () => undefined };
    followed.stop = followTable(client, driver, (table) => {
      followed.table = table;
      triggerRef(drivers);
    });
    return followed;
  };

  const unlink = client.subscribe(LINKS, ({ value, error }) => {
    if (error !== undefined && drivers.value !== undefined) return;
    // refused: the UI cannot know of any driver
    const parsed = links.safeParse(error === undefined ? value : []);
    if (!parsed.success) return;
    const before = drivers.value ?? new Map<string, Followed>();
    // one that is down is still listed, and keeps its table
    const listed = new Set(parsed.data.map(({ driver }) => driver));
    for (const [driver, { stop }] of before) if (!listed.has(driver)) stop();
    drivers.value = new Map(
      [...listed].map((driver) => [driver, before.get(driver) ?? follow(driver)]),
    );
  });

  return {
    can(address) {
      const colon = address.indexOf(':');
      const tail = address.slice(colon + 1);
      // an address of the api, or a reserved tail: the server decides
      if (colon === -1 || tail.startsWith('$')) return true;
      if (drivers.value === undefined) return false;
      const followed = drivers.value.get(address.slice(0, colon));
      // without `acl` a device has no `privilege`, so no mark is enforced
      return followed === undefined || followed.table?.has(tail) === true;
    },
    driversOf(driverTypeName) {
      return [...(drivers.value ?? [])]
        .filter(([, { table }]) => table?.driverTypeName === driverTypeName)
        .map(([driver]) => driver);
    },
    stop() {
      unlink();
      for (const { stop } of drivers.value?.values() ?? []) stop();
    },
  };
}
