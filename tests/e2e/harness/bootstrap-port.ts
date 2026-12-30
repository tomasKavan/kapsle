import { createServer, type Server } from 'node:net';
import { onTestFinished, vi } from 'vitest';

/** The default port of `bootstrap` (03 §6.1). */
export const BOOTSTRAP_PORT = 8088;

/** Whoever listens here may use {@link BOOTSTRAP_PORT}; a process that dies frees it. */
const LOCK_PORT = 18_088;
const WAIT = { timeout: 30_000, interval: 50 };

/**
 * Keeps {@link BOOTSTRAP_PORT} for one test: test files run in parallel. Call it before the daemon
 * starts: `onTestFinished` hooks run last registered first, so the daemon stops before the release.
 */
export async function takeBootstrapPort(): Promise<void> {
  const lock = await vi.waitFor(
    () =>
      new Promise<Server>((resolve, reject) => {
        const server = createServer();
        server.once('error', reject);
        server.listen(LOCK_PORT, '127.0.0.1', () => {
          resolve(server);
        });
      }),
    WAIT,
  );
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        lock.close(() => {
          resolve();
        });
      }),
  );
}
