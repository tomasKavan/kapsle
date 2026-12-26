import { createReadStream } from 'node:fs';
import { open, readdir, stat, statfs } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';

import type { FileRead, HostResult, SystemHost } from './system-host.js';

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

async function readFrom(path: string, offset: number, maxBytes: number): Promise<FileRead> {
  const handle = await open(path, 'r');
  try {
    // Of the open file: the path may name another one by now.
    const { ino, size } = await handle.stat();
    const buffer = Buffer.alloc(Math.max(0, Math.min(maxBytes, size - offset)));
    let filled = 0;
    while (filled < buffer.length) {
      const rest = buffer.length - filled;
      const { bytesRead } = await handle.read(buffer, filled, rest, offset + filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return { inode: ino, bytes: buffer.subarray(0, filled) };
  } finally {
    await handle.close();
  }
}

/** The real host: `node:fs` and `node:os`. */
export const nodeSystemHost: SystemHost = {
  readFile: (path, maxBytes) => answer(() => readStart(path, maxBytes)),
  statFile: (path) =>
    answer(async () => {
      const { ino, size } = await stat(path);
      return { inode: ino, size };
    }),
  readFileAt: (path, offset, maxBytes) => answer(() => readFrom(path, offset, maxBytes)),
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
