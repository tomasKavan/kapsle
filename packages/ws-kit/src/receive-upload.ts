import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';

import type { Logger } from '@kapsle/module-sdk';

import type { UploadRef, Uploads } from './create-uploads.js';
import { emptyResponse } from './empty-response.js';

/** Writes the body to the file of `target` and answers. */
async function store(
  uploads: Uploads,
  target: UploadRef,
  req: IncomingMessage,
  res: ServerResponse,
  log: Logger,
): Promise<void> {
  target.state = 'arriving';
  const hash = createHash('sha512');
  let size = 0;
  // 33 §9: an unknown or expired ref. Answered before the pipeline's abort cuts the connection.
  const gone = (): void => {
    emptyResponse(res, 404, { connection: 'close' });
  };
  target.removed.addEventListener('abort', gone, { once: true });
  try {
    await pipeline(
      req,
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          hash.update(chunk);
          size += chunk.length;
          yield chunk;
        }
      },
      createWriteStream(target.file, { mode: 0o600 }),
      // the server's `requestTimeout` is the deadline, the end of the ref another one
      { signal: target.removed },
    );
  } catch (error) {
    uploads.discard(target.file);
    target.state = 'empty';
    // a cut connection or a removed ref is nothing to report
    const cut = error instanceof Error && 'code' in error && error.code === 'ECONNRESET';
    if (!target.removed.aborted && !cut) log.error('upload not stored', error);
    if (!res.destroyed && !res.headersSent) emptyResponse(res, 500);
    return;
  } finally {
    target.removed.removeEventListener('abort', gone);
  }
  // removed after the last byte, before this ran: `gone` may have missed it
  if (target.removed.aborted) {
    uploads.discard(target.file);
    if (!res.headersSent) emptyResponse(res, 404);
    return;
  }
  const sha512 = `sha512-${hash.digest('base64')}`;
  if (target.sha512 !== undefined && target.sha512 !== sha512) {
    uploads.discard(target.file);
    uploads.remove(target.ref);
    emptyResponse(res, 422);
    return;
  }
  target.state = 'stored';
  target.size = size;
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ size, sha512 }));
}

/** The status a POST is refused with before its body is read (33 §9). */
function refusalOf(target: UploadRef, length: string | undefined): number | undefined {
  if (target.state !== 'empty') return 409;
  if (length === undefined) return 411;
  return Number(length) > target.maxBytes ? 413 : undefined;
}

/** A `POST /upload` (33 §9). */
export async function receiveUpload(
  uploads: Uploads,
  req: IncomingMessage,
  res: ServerResponse,
  log: Logger,
): Promise<void> {
  const ref = req.headers['x-kapsle-upload'];
  const target = typeof ref === 'string' ? uploads.find(ref) : undefined;
  const refusal = target === undefined ? 404 : refusalOf(target, req.headers['content-length']);
  if (target === undefined || refusal !== undefined) {
    req.resume();
    emptyResponse(res, refusal ?? 404);
    return;
  }
  await uploads.track(store(uploads, target, req, res, log));
}
