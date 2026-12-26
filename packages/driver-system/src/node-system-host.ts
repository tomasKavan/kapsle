import type { SystemHost } from './system-host.js';

function notImplemented(): never {
  throw new Error('NotImplemented');
}

/** The real host: `node:fs` and `node:os`. */
export const nodeSystemHost: SystemHost = {
  readFile: notImplemented,
  readDir: notImplemented,
  statfs: notImplemented,
  networkInterfaces: notImplemented,
};
