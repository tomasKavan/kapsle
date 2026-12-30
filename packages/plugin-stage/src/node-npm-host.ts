import { execFile } from 'node:child_process';

import { processEnvironment } from './config/process-environment.js';
import type { NpmChild, NpmCommand, NpmExit, NpmHost } from './npm-host.js';

/** The real process. */
export function nodeNpmHost(): NpmHost {
  return { execPath: process.execPath, env: processEnvironment(), start };
}

function start({ file, args, cwd, env }: NpmCommand): NpmChild {
  let settle: (exit: NpmExit) => void;
  const ended = new Promise<NpmExit>((resolve) => {
    settle = resolve;
  });
  // The default limit of 1 MiB would kill an npm that prints many warnings.
  const options = { cwd, env, maxBuffer: Infinity };
  const child = execFile(file, [...args], options, (error, stdout, stderr) => {
    const code = error === null ? 0 : (error.code ?? null);
    settle(
      // A string is the code of a system error: there was no process.
      typeof code === 'string'
        ? { kind: 'not-started', message: error?.message ?? code }
        : { kind: 'exited', code, stdout, stderr },
    );
  });
  return {
    ended,
    kill: () => {
      child.kill('SIGKILL');
    },
  };
}
