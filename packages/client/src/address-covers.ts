import { covers } from './covers.js';

/**
 * Whether an event of `address` belongs to a subscription of `subscribed`: the same driver, and
 * `covers` on the tails. An address of the api covers only itself (33 §3.1). Not exported.
 */
export function addressCovers(subscribed: string, address: string): boolean {
  const colon = subscribed.indexOf(':');
  if (colon === -1) return subscribed === address;
  return (
    address.startsWith(subscribed.slice(0, colon + 1)) &&
    covers(subscribed.slice(colon + 1), address.slice(colon + 1))
  );
}
