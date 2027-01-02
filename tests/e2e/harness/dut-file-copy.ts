import { spawn } from 'node:child_process';
import { open, type FileHandle } from 'node:fs/promises';

import type { DutName, SshLogin } from '@kapsle/rig';

/** Copies files of this host to the DUTs. */
export interface DutFileCopy {
  /**
   * Replaces `to`, whose directory exists. Rejects with the path when `from` is no readable file,
   * and with the DUT and the reason when it does not arrive whole; `to` may then hold a part of it.
   *
   * @param deadlineMs for the login and the copy together
   */
  copy(dut: DutName, from: string, to: string, deadlineMs: number): Promise<void>;
}

/** As `createDutSsh` of `@kapsle/rig`. */
const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5'];

/** What is kept of the errors of `ssh` and the DUT. */
const MAX_ERROR_CHARS = 4_000;

/**
 * Copies with the program `ssh` of `PATH`, the file on its stdin: Linux limits one argument of a
 * command to 128 KiB, and a release file has many MB. `DutSsh` gives a command no input.
 *
 * @param logins `duts` of `rig.yaml`
 */
export function createDutFileCopy(logins: Readonly<Record<DutName, SshLogin>>): DutFileCopy {
  return {
    copy: async (dut, from, to, deadlineMs) => {
      const file = await openFile(from);
      try {
        const { host, ssh: user } = logins[dut];
        const args = [...SSH_OPTIONS, `${user}@${host}`, `cat > ${quoted(to)}`];
        const problem = await sendFile(args, file, deadlineMs);
        if (problem !== undefined) {
          throw new Error(`${dut}: copying ${from} to ${to} failed: ${problem}`);
        }
      } finally {
        await file.close();
      }
    },
  };
}

async function openFile(path: string): Promise<FileHandle> {
  const file = await open(path); // its error has the path
  if ((await file.stat()).isFile()) return file;
  await file.close();
  // `ssh` would read nothing, and an empty file would arrive
  throw new Error(`${path} is not a file`);
}

/** @returns why it failed; `undefined` when the command ended well */
function sendFile(
  args: readonly string[],
  file: FileHandle,
  deadlineMs: number,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = spawn('ssh', args, {
      stdio: [file.fd, 'ignore', 'pipe'],
      killSignal: 'SIGKILL',
      // 0 would mean no limit
      timeout: Math.max(1, Math.ceil(deadlineMs)),
    });
    let errors = '';
    child.stderr?.setEncoding('utf8').on('data', (text: string) => {
      errors = `${errors}${text}`.slice(-MAX_ERROR_CHARS);
    });
    child.once('error', (error) => {
      resolve(error.message);
    });
    child.once('close', (code) => {
      if (code === 0) resolve(undefined);
      else if (code === null) resolve(`no end within ${String(deadlineMs)} ms`);
      else resolve(`exit code ${String(code)}, ${errors.trim()}`);
    });
  });
}

/** One word for the shell of the DUT. */
function quoted(text: string): string {
  return `'${text.replaceAll("'", String.raw`'\''`)}'`;
}
