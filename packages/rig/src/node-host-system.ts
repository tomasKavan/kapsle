import { execFile } from 'node:child_process';
import { constants, readdir, readFile, writeFile } from 'node:fs/promises';

import type { HostSystem } from './host-system.js';

/** Our own choice, not measured: the commands of libgpiod end at once. */
const COMMAND_TIMEOUT_MS = 5_000;

/** The real system. */
export function nodeHostSystem(): HostSystem {
  return {
    readFile: (path) => readFile(path, 'utf8'),
    // not `r+`: the file `export` of the PWM may only be written, never read
    writeFile: (path, content) => writeFile(path, content, { flag: constants.O_WRONLY }),
    list: (path) => readdir(path),
    run,
  };
}

function run(command: string, args: readonly string[]): Promise<string> {
  const options = { timeout: COMMAND_TIMEOUT_MS, killSignal: 'SIGKILL' } as const;
  return new Promise((resolve, reject) => {
    execFile(command, [...args], options, (error, stdout, stderr) => {
      if (error === null) {
        resolve(stdout);
        return;
      }
      const reason =
        error.killed === true
          ? `did not end within ${String(COMMAND_TIMEOUT_MS)} ms`
          : stderr.trim() || error.message;
      reject(new Error(`${command}: ${reason}`, { cause: error }));
    });
  });
}
