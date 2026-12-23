import type { Writable } from 'node:stream';

/** Resolves when everything written to `stream` so far is out; at once if it takes no more. */
export function drainStream(stream: Writable): Promise<void> {
  if (stream.writableEnded || stream.destroyed) return Promise.resolve();
  return new Promise((resolve) => {
    stream.write('', () => {
      resolve();
    });
  });
}
