import type { IncomingMessage } from 'node:http';

export type Body =
  | { readonly kind: 'complete'; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly kind: 'too-large' }
  | { readonly kind: 'aborted' };

/**
 * Reads the body of a request, keeping at most `maxBytes`. The rest of a larger one is discarded.
 * The server's `requestTimeout` is the deadline.
 */
export function readBody(req: IncomingMessage, maxBytes: number): Promise<Body> {
  return new Promise((resolve) => {
    let chunks: Buffer[] = [];
    let length = 0;
    const refuse = (): void => {
      chunks = [];
      req.removeAllListeners('data');
      req.resume();
      resolve({ kind: 'too-large' });
    };
    const abort = (): void => {
      resolve({ kind: 'aborted' });
    };
    req.on('error', abort);
    req.on('close', abort);
    if (Number(req.headers['content-length'] ?? 0) > maxBytes) {
      refuse();
      return;
    }
    req.on('data', (chunk: Buffer) => {
      length += chunk.length;
      if (length > maxBytes) refuse();
      else chunks.push(chunk);
    });
    req.on('end', () => {
      resolve({ kind: 'complete', bytes: new Uint8Array(Buffer.concat(chunks)) });
    });
  });
}
