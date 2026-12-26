// The `ctx.mainControl` inside the thread or process of the `main` driver (02 §8, 03 §2.2).
import type { ControlSnapshot, Logger, MainControl } from '@kapsle/module-sdk';

import type { ControlCall } from './runner-messages.js';

/** The instance's end of the control channel. */
export interface ControlPort {
  readonly control: MainControl;
  /** A later snapshot of `main`. */
  update(snapshot: ControlSnapshot): void;
  /** The answer of the call `id`. */
  settle(id: number, error?: string): void;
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
  const open = new Map<number, (error?: string) => void>();
  const gone = 'the control channel is closed';

  const call = (make: (id: number) => ControlCall): Promise<void> =>
    new Promise((resolve, reject) => {
      if (closed) {
        reject(new Error(gone));
        return;
      }
      last += 1;
      open.set(last, (error) => {
        if (error === undefined) resolve();
        else reject(new Error(error));
      });
      post(make(last));
    });
  const settle = (id: number, error?: string): void => {
    open.get(id)?.(error);
    open.delete(id);
  };
  const unimplemented = (member: keyof MainControl): Promise<never> =>
    Promise.reject(new Error(`NotImplemented: MainControl.${member}`));

  return {
    control: Object.freeze<MainControl>({
      snapshot: () => latest,
      onChange: (cb) => {
        listeners.push(cb);
      },
      // TODO(#403): carry these two over the channel.
      validate: () => unimplemented('validate'),
      apply: () => unimplemented('apply'),
      restart: (key) => call((id) => ({ op: 'controlCall', id, method: 'restart', key })),
      reload: () => call((id) => ({ op: 'controlCall', id, method: 'reload' })),
      restartDaemon: () => call((id) => ({ op: 'controlCall', id, method: 'restartDaemon' })),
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
