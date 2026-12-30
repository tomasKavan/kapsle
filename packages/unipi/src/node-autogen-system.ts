import { execFile } from 'node:child_process';
import { access, chmod, open, readFile, rename, rm } from 'node:fs/promises';

import type { AutogenSystem, CommandResult } from './autogen-system.js';

/** systemd's default job timeout (`DefaultTimeoutStartSec`), which `try-restart` waits for. */
const COMMAND_TIMEOUT_MS = 90_000;

/** The real system. */
export function nodeAutogenSystem(): AutogenSystem {
  return {
    readFile: (path) => unlessMissing(readFile(path, 'utf8'), undefined),
    exists: (path) =>
      unlessMissing(
        access(path).then(() => true),
        false,
      ),
    async writeFile(path, content) {
      // one a crash left behind would keep its owner and mode
      await rm(path, { force: true });
      const file = await open(path, 'wx', 0o600);
      try {
        await file.writeFile(content);
        await file.sync();
      } finally {
        await file.close();
      }
    },
    async setOwner(path, owner, group) {
      // `chown` of Node takes numbers only
      const result = await run('chown', ['--', `${owner}:${group}`, path]);
      if (!result.ok) throw new Error(result.message);
    },
    setMode: (path, mode) => chmod(path, mode),
    rename: (from, to) => rename(from, to),
    remove: (path) => rm(path, { force: true }),
    run,
    // eslint-disable-next-line no-restricted-syntax -- `generatedAt` is calendar time (02 §4.2)
    now: () => new Date(),
    report: (line) => {
      process.stderr.write(`${line}\n`);
    },
  };
}

function run(command: string, args: readonly string[]): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(command, [...args], { timeout: COMMAND_TIMEOUT_MS }, (error, stdout, stderr) => {
      if (error === null) {
        resolve({ ok: true, stdout });
        return;
      }
      resolve({
        ok: false,
        kind: error.code === 'ENOENT' ? 'not-found' : 'failed',
        message: `${command}: ${stderr.trim() || error.message}`,
      });
    });
  });
}

async function unlessMissing<T, M>(read: Promise<T>, missing: M): Promise<T | M> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return missing;
    throw error;
  }
}
