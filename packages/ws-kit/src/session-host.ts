import type { Upgrade } from './upgrade.js';
import type { WireConnection } from './wire-connection.js';

/** The session protocol of one api (33 §2). */
export interface SessionHost {
  /**
   * Runs one connection: the hello timer, the extensions in list order, then requests.
   *
   * @param upgrade - becomes `Session.upgrade`; without it `ip` is empty and there are no headers
   */
  acceptConnection(conn: WireConnection, upgrade?: Upgrade): void;
  /** Closes every connection with 1001. */
  stop(): Promise<void>;
}
