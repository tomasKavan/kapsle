import { createServer, type Server } from 'node:net';

import { onTestFinished } from 'vitest';

/** Both ends belong to it. */
export interface PortRange {
  readonly from: number;
  readonly to: number;
}

/**
 * Below the ports the OS gives out itself (by default Linux from 32768, macOS from 49152), above
 * those `fetch` refuses (up to 10080, https://fetch.spec.whatwg.org/#port-blocking), and without the
 * fixed ports of the tests: 8088, 8401, 18088.
 */
const PORTS: PortRange = { from: 26_000, to: 31_999 };
/** The lock of a port is this far below it, so the locks of {@link PORTS} are from 20000 to 25999. */
const LOCK_DISTANCE = 6_000;

/** `undefined` is every address, IPv6 too where there is one. */
const HOSTS = ['127.0.0.1', '0.0.0.0', undefined];

/** Listens, or is `undefined` when somebody else does. */
function tryListen(port: number, host: string | undefined): Promise<Server | undefined> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') resolve(undefined);
      else reject(error);
    });
    server.listen({ port, host }, () => {
      resolve(server);
    });
  });
}

const close = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });

/** One address after the other: macOS lets a server on one address and one on all share a port. */
async function isFree(port: number): Promise<boolean> {
  for (const host of HOSTS) {
    const server = await tryListen(port, host);
    if (server === undefined) return false;
    await close(server);
  }
  return true;
}

/**
 * A port where nobody listens, kept for this test: no other call gets it before the test ends, also
 * not in another process. Call it before the server starts: `onTestFinished` hooks run last
 * registered first, so the server stops before the release.
 *
 * The port itself stays closed. What is held is a socket on its lock port, which a process that dies
 * frees.
 *
 * @param range only the tests of this function pass one; `from` is above 6000
 */
export async function freePortIn(range: PortRange = PORTS): Promise<number> {
  const count = range.to - range.from + 1;
  // a random start: a port just released is seldom the next one taken
  const start = Math.floor(Math.random() * count);
  for (let i = 0; i < count; i++) {
    const port = range.from + ((start + i) % count);
    const lock = await tryListen(port - LOCK_DISTANCE, '127.0.0.1');
    if (lock === undefined) continue;
    if (await isFree(port)) {
      onTestFinished(() => close(lock));
      return port;
    }
    await close(lock);
  }
  throw new Error(`no free port from ${String(range.from)} to ${String(range.to)}`);
}
