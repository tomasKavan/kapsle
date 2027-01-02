import { execFile } from 'node:child_process';

import type { DutName } from './dut-name.js';
import type { DutSsh, SshResult } from './dut-ssh.js';
import type { DutEntry } from './rig-file.js';

/** Where a DUT takes an SSH login. */
export type SshLogin = Pick<DutEntry, 'host' | 'ssh'>;

/** The exit code of `ssh` for an error of its own, by its man page. */
const SSH_ERROR = 255;

/** As `scripts/rig/setup-host.sh` sets it. */
const CONNECT_S = 5;

/** A journal or an install log may be long. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/**
 * Runs commands on the DUTs with the program `ssh` of `PATH`. At the deadline its process is
 * stopped. A command that itself ends with 255 cannot be told from a failed login.
 *
 * @param logins `duts` of `rig.yaml`
 */
export function createDutSsh(logins: Readonly<Record<DutName, SshLogin>>): DutSsh {
  return {
    run: (dut, command, deadlineMs) => {
      const { host, ssh: user } = logins[dut];
      const login = `${user}@${host}`;
      // ends before the deadline, so that a DUT without power is `unreachable` and not `timeout`
      const connectS = Math.max(1, Math.min(CONNECT_S, Math.floor(deadlineMs / 1000) - 1));
      const options = ['-o', 'BatchMode=yes', '-o', `ConnectTimeout=${String(connectS)}`];
      return runSsh([...options, login, command], login, deadlineMs);
    },
  };
}

function runSsh(args: readonly string[], login: string, deadlineMs: number): Promise<SshResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'ssh',
      args,
      {
        encoding: 'utf8',
        killSignal: 'SIGKILL',
        maxBuffer: MAX_OUTPUT_BYTES,
        // 0 would mean no limit
        timeout: Math.max(1, Math.ceil(deadlineMs)),
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ ok: true, stdout });
        } else if (error.code === SSH_ERROR) {
          const message = stderr.trim() || `no SSH login at ${login}`;
          resolve({ ok: false, kind: 'unreachable', message });
        } else if (typeof error.code === 'number') {
          resolve({ ok: false, kind: 'failed', code: error.code, stdout, stderr });
        } else if (error.killed === true && typeof error.code !== 'string') {
          const message = `${login}: no end within ${String(deadlineMs)} ms`;
          resolve({ ok: false, kind: 'timeout', message });
        } else {
          // `ssh` did not start, or wrote too much
          reject(new Error(`ssh to ${login}: ${error.message}`, { cause: error }));
        }
      },
    );
    // a command that reads its input must not wait for it
    child.stdin?.end();
  });
}
