import { HOST_RELAYS } from './host-boards.js';
import type { Name } from './name.js';

/** A contact of a relay of the host. */
export interface RelayContact {
  readonly relay: Name;
  /** The state of the relay in which the contact is closed: `NO` on, `NC` off. */
  readonly closedWhen: boolean;
}

/** Reads `MC.01.RO.08.NC`; `undefined` when it is no `NO` or `NC` contact of the host. */
export function relayContact(name: Name): RelayContact | undefined {
  const relay = name.slice(0, -'.NO'.length);
  const contact = name.slice(relay.length);
  if (!HOST_RELAYS.includes(relay) || (contact !== '.NO' && contact !== '.NC')) return undefined;
  return { relay, closedWhen: contact === '.NO' };
}
