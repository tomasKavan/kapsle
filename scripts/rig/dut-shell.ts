import type { DutName, DutSsh } from '@kapsle/rig';

import { messageOf } from './message-of.ts';

/** How a command on the DUT ended. */
export type ShellResult =
  | { readonly ok: true; readonly stdout: string }
  | {
      readonly ok: false;
      /** `undefined`: no login, or no end before the deadline. */
      readonly code: number | undefined;
      readonly stdout: string;
      readonly stderr: string;
      /** For the results: the command and why it failed. */
      readonly reason: string;
    };

/** Runs a command on one DUT. Never rejects. */
export type DutShell = (command: string, deadlineMs?: number) => Promise<ShellResult>;

/** For a command that only reads. Our own choice, not measured: a generous upper bound. */
const READ_DEADLINE_MS = 60_000;

/** The shell of `dut` over `ssh`. */
export function createDutShell(ssh: DutSsh, dut: DutName): DutShell {
  return async (command, deadlineMs = READ_DEADLINE_MS) => {
    const failed = (why: string, code?: number, stdout = '', stderr = ''): ShellResult => ({
      ok: false,
      code,
      stdout,
      stderr,
      reason: `${command}: ${why}`,
    });
    try {
      const result = await ssh.run(dut, command, deadlineMs);
      if (result.ok) return result;
      if (result.kind !== 'failed') return failed(result.message);
      const { code, stdout, stderr } = result;
      return failed(`exit code ${String(code)} ${stderr}`.trim(), code, stdout, stderr);
    } catch (error) {
      // `ssh` did not start, or the output was too long
      return failed(messageOf(error));
    }
  };
}
