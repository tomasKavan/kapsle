// The file a `Worker` or a forked process runs (02 §8).
import { parentPort } from 'node:worker_threads';

import { runBootstrap } from './bootstrap.js';
import { value } from './runner-messages.js';

if (parentPort !== null) {
  const port = parentPort;
  runBootstrap({
    postMessage: (msg) => {
      port.postMessage(msg);
    },
    onMessage: (cb) => {
      port.on('message', cb);
    },
  });
} else {
  // A forked process does not outlive `main`.
  process.on('disconnect', () => process.exit());
  runBootstrap({
    postMessage: (msg) => {
      process.send?.(msg);
    },
    onMessage: (cb) => {
      process.on('message', (msg) => {
        cb(value.parse(msg));
      });
    },
  });
}
