import { execFile } from 'node:child_process';

/** How a command ended. */
export interface Ended {
  /** The exit code; `undefined` when it did not start or was stopped at the deadline. */
  readonly code: number | undefined;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CommandOptions {
  readonly cwd: string;
  readonly timeoutMs: number;
}

const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/**
 * The environment without what an outer `npm run` adds, which would steer a nested npm, and without
 * tokens, `GH_TOKEN` or `CLAUDE_CODE_OAUTH_TOKEN`: the code of a branch has no use for them.
 */
export function childEnv(): Record<string, string> {
  return Object.fromEntries(
    // eslint-disable-next-line no-restricted-syntax -- the environment of a child process
    Object.entries(process.env).flatMap(([name, value]) =>
      value === undefined || /^(npm_|INIT_CWD$)|_TOKEN$/.test(name) ? [] : [[name, value]],
    ),
  );
}

/** Runs a command to its end, whatever its exit code. */
export function tryCommand(
  command: string,
  args: readonly string[],
  { cwd, timeoutMs }: CommandOptions,
): Promise<Ended> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        cwd,
        env: childEnv(),
        timeout: timeoutMs,
        maxBuffer: MAX_OUTPUT_BYTES,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (error === null) resolve({ code: 0, stdout, stderr });
        else if (typeof error.code === 'number') resolve({ code: error.code, stdout, stderr });
        else resolve({ code: undefined, stdout, stderr: `${stderr}${error.message}` });
      },
    );
  });
}

/** Runs a command and returns its stdout. Any end but exit code 0 rejects, with the whole output. */
export async function runCommand(
  command: string,
  args: readonly string[],
  options: CommandOptions,
): Promise<string> {
  const { code, stdout, stderr } = await tryCommand(command, args, options);
  if (code !== 0) {
    throw new Error(`${[command, ...args].join(' ')} failed\n${stdout}\n${stderr}`.trim());
  }
  return stdout;
}
