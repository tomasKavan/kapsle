import type { MdnsAdvertiser } from './mdns-advertiser.js';

/** The external boundaries of a listener; production passes none (basics/03 §1.1.6). */
export interface WsListenerDeps {
  readonly mdns?: MdnsAdvertiser;
}
