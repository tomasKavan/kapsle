import type { Clock, Logger } from '@kapsle/module-sdk';

import type { LineTransportConfig } from './line-transport-config.js';
import type { LineTransport } from './line-transport.js';

/**
 * A serial or TCP line that reconnects by itself (13 §2, §5). Nothing is opened before `open()`.
 *
 * @throws on a malformed `path`, `host` or `port`
 */
export function createLineTransport(
  config: LineTransportConfig,
  deps: { readonly clock: Clock; readonly log: Logger },
): LineTransport {
  throw new Error(
    `NotImplemented: createLineTransport(${config.kind}) at ${String(deps.clock.now())}`,
  );
}
