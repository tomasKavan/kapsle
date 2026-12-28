import { isMainThread } from 'node:worker_threads';

import type { Clock, Logger } from '@kapsle/module-sdk';

import { connectSerial } from './connect-serial.js';
import { connectTcp } from './connect-tcp.js';
import type { LineTransportConfig } from './line-transport-config.js';
import type { LineTransport } from './line-transport.js';
import { superviseLine } from './supervise-line.js';

const MAX_PORT = 65_535;

/**
 * A serial or TCP line that reconnects by itself (13 §2, §5). Nothing is opened before `open()`.
 *
 * @throws on a malformed `path`, `host` or `port`
 * @throws for `kind: 'serial'` in a worker thread, before anything is opened (13 §3)
 */
export function createLineTransport(
  config: LineTransportConfig,
  deps: { readonly clock: Clock; readonly log: Logger },
): LineTransport {
  // A copy: a later change by the caller must not reach the retries.
  const own = { ...config };
  switch (own.kind) {
    case 'serial': {
      if (!isMainThread) {
        throw new Error('line transport: a serial line cannot run in a worker thread');
      }
      if (own.path === '') throw new Error('line transport: `path` is empty');
      return superviseLine(() => connectSerial(own, deps.log), own.path, deps);
    }
    case 'tcp': {
      const { host, port } = own;
      if (host === '') throw new Error('line transport: `host` is empty');
      if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
        throw new Error(`line transport: \`port\` is not a TCP port: ${String(port)}`);
      }
      return superviseLine(
        (signal) => connectTcp(host, port, signal),
        `${host}:${String(port)}`,
        deps,
      );
    }
  }
}
