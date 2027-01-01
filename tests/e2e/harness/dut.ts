import type { Value } from '@kapsle/client';
import type { DutEntry, DutName, DutSsh, SshResult } from '@kapsle/rig';

import { DutApi } from './dut-api.js';
import type { DutEvents } from './dut-events.js';

/** Our own choices, not measured: generous upper bounds (test-rig/02 §4). */
const RUN_DEADLINE_MS = 60_000;
const API_DEADLINE_MS = 2 * 60_000;

/** Owner and mode of basics/01 §3.5: the daemon reads the file by its group. */
const WRITE_CONFIG =
  'base64 -d | install -o root -g kapsle -m 0640 /dev/stdin /etc/kapsle/config.yaml';

/**
 * Without the reset the unit refuses the sixth start in 5 minutes (basics/01 §3.5). The reset fails
 * for a unit that is not loaded, which is no fault.
 */
const RESTART = 'systemctl reset-failed kapsle 2>/dev/null; systemctl restart kapsle';

/**
 * The DUT in use: `kapsle` over its WS API, the system over SSH. The connection opens with the first
 * call that needs it, so a DUT without `kapsle` can be used too, and comes back after a restart.
 * After a power cut the next `get`, `set`, `subscribe` or `restart` brings it back.
 */
export interface Dut {
  /** Rejects with a `ClientError` when the API refuses. */
  get(address: string): Promise<Value>;
  /**
   * Rejects with a `ClientError` when the API refuses. Its code is `connection-lost` when the
   * connection ends before the answer: then the value may be set or not.
   */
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
  /** Closes the connection to the WS API for good: a later call that needs it rejects. */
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
  const { ssh, apiDeadlineMs = API_DEADLINE_MS } = deps;
  const api = new DutApi(`ws://${entry.host}:${String(entry.ws)}/ws`, apiDeadlineMs);

  const run = (command: string, deadlineMs = RUN_DEADLINE_MS): Promise<SshResult> =>
    ssh.run(name, command, deadlineMs);
  const runOrThrow = async (task: string, command: string): Promise<void> => {
    const result = await run(command);
    if (!result.ok) throw new Error(`${name}: ${task} failed: ${reasonOf(result)}`);
  };

  return {
    get: (address) => api.get(address),
    set: (address, value) => api.set(address, value),
    subscribe: (address) => api.subscribe(address),
    run,
    writeConfig: (text) => {
      // base64 needs no quoting in the shell of the DUT
      const encoded = Buffer.from(text, 'utf8').toString('base64');
      return runOrThrow('writing the configuration', `printf %s '${encoded}' | ${WRITE_CONFIG}`);
    },
    restart: async () => {
      await runOrThrow('the restart of kapsle', RESTART);
      // the old process is gone now, so only the new one can answer
      await api.reconnect();
    },
    close: () => {
      api.close();
    },
  };
}

function reasonOf(result: SshResult & { readonly ok: false }): string {
  switch (result.kind) {
    case 'unreachable':
    case 'timeout':
      return result.message;
    case 'failed':
      return `exit code ${String(result.code)}, ${result.stderr.trim()}`;
  }
}
