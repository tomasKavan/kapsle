/**
 * A real `Worker` that owns one line (13 §3, §7). Plain Node runs it, so it loads the built
 * packages, and the types are only stripped.
 *
 * A serial line is only constructed: opening one here would abort the whole test process.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { createLineTransport, type LineTransportConfig } from '@kapsle/line-kit';
import { SystemClock } from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';

export type LineWorkerMessage =
  | { readonly type: 'refused'; readonly error: string }
  | { readonly type: 'created' }
  | { readonly type: 'open'; readonly state: string }
  | { readonly type: 'data'; readonly bytes: Uint8Array };

const post = (message: LineWorkerMessage): void => {
  parentPort?.postMessage(message);
};

// `workerData` is what `sim27` passed: a line config.
// eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
const config: LineTransportConfig = workerData;

let line;
try {
  line = createLineTransport(config, { clock: new SystemClock(), log: new FakeLogger() });
} catch (error) {
  post({ type: 'refused', error: String(error) });
}

if (line !== undefined) {
  if (config.kind === 'serial') {
    post({ type: 'created' });
  } else {
    line.onData((bytes) => {
      post({ type: 'data', bytes });
    });
    await line.open();
    post({ type: 'open', state: line.health().state });
    await line.write(Buffer.from('ping', 'ascii'));
  }
}
