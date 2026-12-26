import type { SystemHost } from './system-host.js';

/** What a test replaces. Production passes nothing and gets the real host. */
export interface SystemDeps {
  readonly host?: SystemHost;
}
