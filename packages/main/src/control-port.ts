// The `ctx.mainControl` inside the thread or process of the `main` driver (02 §8, 03 §2.2).
import type { ControlSnapshot, Logger, MainControl, Value } from '@kapsle/module-sdk';

import { applyResult, validateResult } from './control-result-schema.js';
import type { ControlCall } from './runner-messages.js';

/** The instance's end of the control channel. */
export interface ControlPort {
  readonly control: MainControl;
  /** A later snapshot of `main`. */
  update(snapshot: ControlSnapshot): void;
  /** The answer of the call `id`. */
  settle(id: number, error?: string, result?: Value): void;
  /** Rejects the calls that are open, and every later one. */
  close(): void;
}

export function createControlPort(
  first: ControlSnapshot,
  post: (call: ControlCall) => void,
  log: Logger,
): ControlPort {
  let latest = first;
  let closed = false;
  let last = 0;
  const listeners: ((s: ControlSnapshot) => void)[] = [];
  const open = new Map<number, (error?: string, result?: Value) => void>();
  const gone = 'the control channel is closed';

  const call = (make: (id: number) => ControlCall): Promise<Value | undefined> =>
    new Promise((resolve, reject) => {
      if (closed) {
        reject(new Error(gone));
        return;
      }
      last += 1;
      open.set(last, (error, result) => {
        if (error === undefined) resolve(result);
        else reject(new Error(error));
      });
      post(make(last));
    });
  const settle = (id: number, error?: string, result?: Value): void => {
    open.get(id)?.(error, result);
    open.delete(id);
  };
  const done = async (make: (id: number) => ControlCall): Promise<void> => {
    await call(make);
  };

  return {
    control: Object.freeze<MainControl>({
      snapshot: () => latest,
      onChange: (cb) => {
        listeners.push(cb);
      },
      validate: async (candidate) =>
        validateResult.parse(
          await call((id) => ({ op: 'controlCall', id, method: 'validate', candidate })),
        ),
      apply: async (candidate, baseRevision) =>
        applyResult.parse(
          await call((id) => ({
            op: 'controlCall',
            id,
            method: 'apply',
            candidate,
            baseRevision,
          })),
        ),
      restart: (key) => done((id) => ({ op: 'controlCall', id, method: 'restart', key })),
      reload: () => done((id) => ({ op: 'controlCall', id, method: 'reload' })),
      restartDaemon: () => done((id) => ({ op: 'controlCall', id, method: 'restartDaemon' })),
    }),
    update(snapshot) {
      latest = snapshot;
      for (const listener of listeners) {
        try {
          listener(snapshot);
        } catch (error) {
          log.error('onChange of mainControl failed', error);
        }
      }
    },
    settle,
    close() {
      closed = true;
      for (const id of [...open.keys()]) settle(id, gone);
    },
  };
}
