import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Accept, Line } from './line.js';

/** What `socat -d -d` logs once the port is there and bytes are carried. */
const READY = 'starting data transfer loop';

/** Bounds a `socat` that hangs; a start takes milliseconds, so 5 s leaves room on a loaded box. */
const START_MS = 5000;

interface Socat {
  readonly child: ChildProcessWithoutNullStreams;
  readonly exited: Promise<void>;
}

/**
 * A virtual serial port (simulator/01 §2): `socat` links a pty at the endpoint's path to its own
 * stdin and stdout, which are the simulator's end.
 */
export function createSerialLine(accept: Accept): Line {
  let dir = '';
  let path = '';
  let socat: Socat | undefined;
  /** Settles when the port can be opened; unset while the line is dropped. */
  let up: Promise<void> | undefined;
  let closed = false;

  function write(child: ChildProcessWithoutNullStreams, bytes: Uint8Array): void {
    if (child.stdin.writable) child.stdin.write(bytes);
  }

  /** The one client is whoever has the port open. */
  function read(child: ChildProcessWithoutNullStreams): void {
    // A `socat` that takes no more bytes is a line that is gone.
    child.stdin.on('error', () => child.kill('SIGKILL'));
    const take = accept({
      send: (bytes) => {
        write(child, bytes);
      },
      get gone() {
        return child.killed;
      },
    });
    child.stdout.on('data', take);
  }

  /** Spawns `socat` and resolves once the port can be opened. */
  function start(): Promise<void> {
    const child = spawn('socat', ['-d', '-d', `pty,raw,echo=0,link=${path}`, '-']);
    const exited = new Promise<void>((resolve) => {
      // Also emitted when the process could not be spawned.
      child.on('close', () => {
        resolve();
      });
    });
    socat = { child, exited };
    read(child);

    return new Promise((resolve, reject) => {
      const deadline = AbortSignal.timeout(START_MS);
      let log = '';
      const fail = (reason: string): void => {
        deadline.removeEventListener('abort', late);
        reject(new Error(`\`serial\` needs socat: ${reason}\n${log}`));
      };
      const late = (): void => {
        child.kill('SIGKILL');
        fail(`not up after ${String(START_MS)} ms`);
      };
      const watch = (chunk: Buffer): void => {
        log += chunk.toString();
        if (!log.includes(READY)) return;
        // The stream keeps flowing, so later log lines are drained and dropped.
        child.stderr.off('data', watch);
        deadline.removeEventListener('abort', late);
        resolve();
      };
      deadline.addEventListener('abort', late);
      child.stderr.on('data', watch);
      child.on('error', (error) => {
        fail(error.message);
      });
      // Does nothing when the line was up already.
      void exited.then(() => {
        fail('it ended before the line was up');
      });
    });
  }

  /** `SIGKILL` cannot be ignored, so the wait for the exit ends. */
  function stop(): Promise<void> {
    socat?.child.kill('SIGKILL');
    return socat?.exited ?? Promise.resolve();
  }

  function restart(): Promise<void> {
    return start().catch((error: unknown) => {
      // `close` kills a `socat` that is still starting.
      if (!closed) throw error;
    });
  }

  return {
    async listen() {
      dir = await mkdtemp(join(tmpdir(), 'kapsle-sim-'));
      path = join(dir, 'line');
      try {
        up = start();
        await up;
      } catch (error) {
        await rm(dir, { recursive: true, force: true });
        throw error;
      }
      return { kind: 'serial', path };
    },
    send(bytes) {
      if (socat) write(socat.child, bytes);
    },
    drop() {
      up = undefined;
      // First: the path must be gone by the time a client sees the line close.
      rmSync(path, { force: true });
      return stop();
    },
    restore() {
      if (closed) return Promise.resolve();
      up ??= restart();
      return up;
    },
    async close() {
      closed = true;
      await stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
