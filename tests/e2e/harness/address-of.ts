import type { Name } from '@kapsle/rig';

/**
 * The address in `kapsle` of a name printed on the rig, by the table of test-rig/02 §1.1:
 * `MC.02.RO.21` is `PLC:2.unipi.ro.01`. Throws for a text that is no name, a name of the host and a
 * name without an address; the error holds the name. It does not say that the rig has such a part.
 */
export function addressOf(name: Name): string {
  throw new Error(`NotImplemented: addressOf ${name}`);
}
