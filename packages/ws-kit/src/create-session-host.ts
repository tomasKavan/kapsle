import type { SessionHostOptions } from './session-host-options.js';
import type { SessionHost } from './session-host.js';

/**
 * Builds the session host of an api, at its start.
 *
 * @throws Error when two extensions claim one control type (33 §7)
 */
export function createSessionHost(options: SessionHostOptions): SessionHost {
  throw new Error(`NotImplemented: createSessionHost(${options.apiId})`);
}
