import { createLine } from './create-line.js';
import type { RawLine } from './raw-line.js';

/**
 * Starts a raw line (simulator/01 §6). Endpoints, and the need for `socat`, are as for `startSim`
 * (simulator/01 §2).
 */
export async function startRawLine(opts: {
  readonly transport: 'tcp' | 'serial';
}): Promise<RawLine> {
  let received = Buffer.alloc(0);
  const line = createLine(opts.transport, () => (chunk) => {
    received = Buffer.concat([received, chunk]);
  });
  const endpoint = await line.listen();

  return {
    endpoint,
    send: (bytes) => {
      line.send(bytes);
    },
    get received() {
      return received;
    },
    drop: () => line.drop(),
    restore: () => line.restore(),
    close: () => line.close(),
  };
}
