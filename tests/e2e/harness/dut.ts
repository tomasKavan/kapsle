import type { Value } from '@kapsle/client';
import type { DutEntry, DutName, DutSsh, SshResult } from '@kapsle/rig';

/** What one subscription has heard. */
export interface DutEvents {
  /** The value of the newest event; `undefined` when that event is an error. */
  last(): Value | undefined;
}

/**
 * The DUT in use: `kapsle` over its WS API, the system over SSH. The connection opens with the first
 * call that needs it, so a DUT without `kapsle` can be used too, and comes back after a restart.
 */
export interface Dut {
  /** Rejects with a `ClientError` when the API refuses. */
  get(address: string): Promise<Value>;
  /** Rejects with a `ClientError` when the API refuses. */
  set(address: string, value: Value): Promise<Value>;
  /**
   * Resolves after the first event, which is the current value, so no later change is missed.
   * Rejects with a `ClientError` when the first event is an error. It goes on after a restart.
   */
  subscribe(address: string): Promise<DutEvents>;
  /**
   * Runs a command as the user of `rig.yaml`. A command that fails is a result, not a rejection.
   *
   * @param deadlineMs for the login and the command together; 1 minute by default
   */
  run(command: string, deadlineMs?: number): Promise<SshResult>;
  /** Writes `/etc/kapsle/config.yaml` with the owner and mode of basics/01 §3.5. No restart. */
  writeConfig(text: string): Promise<void>;
  /** Restarts the service `kapsle`. Resolves once its WS API answers again. */
  restart(): Promise<void>;
  /** Closes the connection to the WS API. */
  close(): void;
}

/** What a `Dut` is made of. */
export interface DutDeps {
  readonly ssh: DutSsh;
  /** How long a call waits for the WS API to answer; 2 minutes by default. */
  readonly apiDeadlineMs?: number;
}

/** It connects to nothing before the first call. */
export function createDut(name: DutName, entry: Pick<DutEntry, 'host' | 'ws'>, deps: DutDeps): Dut {
  const notImplemented = (): Promise<never> =>
    Promise.reject(new Error(`NotImplemented: the DUT ${name}`, { cause: { entry, deps } }));
  return {
    get: notImplemented,
    set: notImplemented,
    subscribe: notImplemented,
    run: notImplemented,
    writeConfig: notImplemented,
    restart: notImplemented,
    close: () => {
      throw new Error(`NotImplemented: the DUT ${name}`);
    },
  };
}
