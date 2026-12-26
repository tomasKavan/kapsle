import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { createServer as createTlsServer } from 'node:https';

import type { TlsFiles } from './tls-files.js';

async function pem(file: string): Promise<Buffer> {
  const content = await readFile(file);
  // TLS takes an empty one as none given
  if (content.length === 0) throw new Error(`${file} is empty`);
  return content;
}

/**
 * A server not yet listening, with TLS when `tls` is given (29 §9).
 *
 * @throws Error naming the files when one is missing or invalid
 */
export async function createHttpServer(tls: TlsFiles | undefined): Promise<Server> {
  if (tls === undefined) return createServer();
  const { certFile, keyFile } = tls;
  try {
    const [cert, key] = await Promise.all([pem(certFile), pem(keyFile)]);
    return createTlsServer({ cert, key });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`cannot use the TLS files ${certFile} and ${keyFile}: ${reason}`, {
      cause: error,
    });
  }
}
