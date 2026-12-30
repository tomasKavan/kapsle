import type { DynamicFile, InstanceKey, MainControl } from '@kapsle/module-sdk';

import type { ControlState } from './control-state.js';

/** What `MainControl` makes the daemon do. */
export interface ControlActions {
  /** Steps 3–5 of 02 §7 on static and `candidate`; touches nothing. */
  validate(candidate: DynamicFile): ReturnType<MainControl['validate']>;
  /** Writes the files and answers, then reloads (03 §3.1). */
  apply(candidate: DynamicFile, baseRevision: number): ReturnType<MainControl['apply']>;
  /** Stops and starts one instance. Rejects a key that is no instance of the config. */
  restart(key: InstanceKey): Promise<void>;
  reload(): Promise<unknown>;
  /** Stops the daemon, then exits the process. */
  shutDown(): Promise<void>;
  /** A `reload` or `shutDown` that failed: nobody waits for its end. */
  failed(what: string, error: unknown): void;
}

/** `main`'s side of the control channel of the `main` driver (03 §2.2). */
export function createMainControl(state: ControlState, actions: ControlActions): MainControl {
  /** Answers first, then runs: the caller may be what `run` stops (03 §3.1). */
  const later = (what: string, run: () => Promise<unknown>): Promise<void> => {
    setImmediate(() => {
      run().catch((error: unknown) => {
        actions.failed(what, error);
      });
    });
    return Promise.resolve();
  };
  return {
    snapshot: () => state.snapshot(),
    onChange: (cb) => {
      state.onChange(cb);
    },
    validate: (candidate) => actions.validate(candidate),
    apply: (candidate, baseRevision) => actions.apply(candidate, baseRevision),
    restart: (key) => actions.restart(key),
    reload: () => later('reload', () => actions.reload()),
    restartDaemon: () => later('restartDaemon', () => actions.shutDown()),
  };
}
