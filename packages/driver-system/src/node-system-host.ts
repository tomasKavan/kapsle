import { createReadStream } from 'node:fs';
import { readdir, statfs } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';

import type { HostResult, SystemHost } from './system-host.js';

function unreadable(error: unknown): HostResult<never> {
  return { ok: false, kind: 'unreadable', detail: String(error) };
}

async function answer<T>(call: () => Promise<T>): Promise<HostResult<T>> {
  try {
    return { ok: true, value: await call() };
  } catch (error) {
    return unreadable(error);
  }
}

/** A stream reads to the end of a `/proc` file, whose size `stat` gives as 0. */
async function readStart(path: string, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of createReadStream(path, { end: maxBytes - 1 })) {
    if (chunk instanceof Uint8Array) chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The real host: `node:fs` and `node:os`. */
export const nodeSystemHost: SystemHost = {
  readFile: (path, maxBytes) => answer(() => readStart(path, maxBytes)),
  statFile: () => {
    throw new Error('NotImplemented');
  },
  readFileAt: () => {
    throw new Error('NotImplemented');
  },
  readDir: (path) => answer(() => readdir(path)),
  statfs: (path) => answer(() => statfs(path)),
  networkInterfaces: () => {
    try {
      const entries = Object.entries(networkInterfaces());
      return {
        ok: true,
        value: Object.fromEntries(entries.map(([name, list]) => [name, list ?? []])),
      };
    } catch (error) {
      return unreadable(error);
    }
  },
};
