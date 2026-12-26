import type { Address } from '@kapsle/module-sdk';

/** One `subscribe` of an extension; two on one address both get its events (33 §7). */
export interface Subscription {
  readonly address: Address;
}
