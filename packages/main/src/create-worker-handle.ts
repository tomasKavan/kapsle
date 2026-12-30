import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import type { Placement } from './placement.js';
import { value } from './runner-messages.js';
import type { WorkerHandle } from './worker-handle.js';

// The built file, also when this one runs from `src/`: a thread cannot load TypeScript sources.
const BOOTSTRAP = new URL('../dist/bootstrap-entry.js', import.meta.url);

/** Starts a `Worker` or forks a process that runs the bootstrap (02 §8). */
export function createWorkerHandle(placement: Placement): WorkerHandle {
  return placement === 'worker_thread' ? threadHandle() : processHandle();
}

function threadHandle(): WorkerHandle {
  const worker = new Worker(BOOTSTRAP);
  return {
    threadId: worker.threadId,
    postMessage: (msg) => {
      worker.postMessage(msg);
    },
    onMessage: (cb) => {
      worker.on('message', cb);
    },
    onError: (cb) => {
      worker.on('error', cb);
    },
    onExit: (cb) => {
      worker.on('exit', cb);
    },
    async terminate() {
      await worker.terminate();
    },
  };
}

function processHandle(): WorkerHandle {
  const child = fork(fileURLToPath(BOOTSTRAP));
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => {
      resolve();
    });
    // A process that never started has no `exit`.
    child.on('error', () => {
      if (child.pid === undefined) resolve();
    });
  });
  return {
    // absent when the process never started
    ...(child.pid === undefined ? {} : { pid: child.pid }),
    postMessage: (msg) => {
      // A process that is gone reports it by `exit`. No message of a runner is `null`.
      if (child.connected && msg !== null) child.send(msg);
    },
    onMessage: (cb) => {
      child.on('message', (msg) => {
        cb(value.parse(msg));
      });
    },
    onError: (cb) => {
      child.on('error', cb);
    },
    onExit: (cb) => {
      // Killed by a signal there is no code.
      child.on('exit', (code) => {
        cb(code ?? 1);
      });
    },
    async terminate() {
      // Not `SIGTERM`: a module that does not answer may ignore it.
      child.kill('SIGKILL');
      await exited;
    },
  };
}
