import type { Value } from '@kapsle/client';
import {
  isDriverKitIntrospection,
  type DriverId,
  type DriverKitIntrospection,
  type MessagingHandle,
} from '@kapsle/module-sdk';
import { z } from 'zod';

import type { ContextRegistry } from './context-registry.js';
import { filterIntrospection } from './filter-introspection.js';
import type { Gate } from './gate.js';
import type { SubscriptionHub } from './subscription-hub.js';

/** The api's copy of a driver's introspection as its view has it (33 §7). */
function viewed(gate: Gate, driver: DriverId): DriverKitIntrospection | undefined {
  const table = gate.table(driver);
  if (table === undefined) return undefined;
  // the guards take a wire value, which it came as
  const full: Value = z.custom<Value>().parse(table.full);
  const seen = filterIntrospection(full, table);
  return isDriverKitIntrospection(seen) ? seen : undefined;
}

/**
 * Wires the extensions' contexts to the parts of their session host. Returns what drops every
 * subscription and callback of theirs (33 §7).
 */
export function attachContexts(
  contexts: ContextRegistry,
  gate: Gate,
  hub: SubscriptionHub,
  messaging: MessagingHandle,
): () => void {
  gate.watch({
    introspected: (driver, event) => {
      hub.introspected(driver, event);
    },
    tabled: (driver, first) => {
      hub.tabled(driver, first);
      const introspection = viewed(gate, driver);
      if (introspection !== undefined) contexts.introspected(driver, introspection);
    },
    dropped: (driver) => {
      hub.dropped(driver);
      contexts.introspected(driver, undefined);
    },
    linksChanged: () => {
      hub.linksChanged();
      contexts.linksChanged();
    },
  });
  const offLink = messaging.onLink((driver, up) => {
    const own = messaging.links().some((link) => link.driver === driver && link.private === true);
    if (up && own) hub.privateLinkUp(driver);
    contexts.linkChanged(driver, up);
  });
  contexts.attach({
    gate,
    publish: (address, value, to) => {
      hub.publish(address, value, to);
    },
    listen: (listener) => hub.listen(listener),
  });
  return () => {
    offLink();
    contexts.stop();
    hub.dropListeners();
  };
}
