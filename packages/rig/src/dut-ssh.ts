import type { DutName } from './dut-name.js';

/** How a command on a DUT ended. */
export type SshResult =
  | { readonly ok: true; readonly stdout: string }
  /** No login: the DUT is off, starts or stops. */
  | { readonly ok: false; readonly kind: 'unreachable'; readonly message: string }
  /** Logged in, but the command did not end before the deadline. */
  | { readonly ok: false; readonly kind: 'timeout'; readonly message: string }
  | {
      readonly ok: false;
      readonly kind: 'failed';
      readonly code: number;
      readonly stdout: string;
      readonly stderr: string;
    };

/** Runs commands on the DUTs. */
export interface DutSsh {
  /**
   * Never rejects for a DUT that does not answer.
   *
   * @param deadlineMs for the login and the command together
   */
  run(dut: DutName, command: string, deadlineMs: number): Promise<SshResult>;
}
