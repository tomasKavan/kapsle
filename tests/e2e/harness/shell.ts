import { execFile } from 'node:child_process';

/** How a command ended. */
export interface Ended {
  /** The exit code; `undefined` when it did not start or was killed. */
  readonly code: number | undefined;
  readonly stdout: string;
  readonly stderr: string;
}

/** The environment without what the outer `npm run` adds, which would steer a nested npm. */
export function cleanEnv(): Record<string, string> {
  return Object.fromEntries(
    // eslint-disable-next-line no-restricted-syntax -- the environment of a child process
    Object.entries(process.env).flatMap(([name, value]) =>
      value === undefined || /^(npm_|INIT_CWD$|VITEST)/.test(name) ? [] : [[name, value]],
    ),
  );
}

/** Runs a command to its end, whatever its exit code. */
export const tryRun = (
  command: string,
  args: readonly string[],
  cwd: string,
  env: Record<string, string> = cleanEnv(),
): Promise<Ended> =>
  new Promise((resolve) => {
    execFile(
      command,
      args,
      { cwd, env, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error === null) resolve({ code: 0, stdout, stderr });
        else if (typeof error.code === 'number') resolve({ code: error.code, stdout, stderr });
        else resolve({ code: undefined, stdout, stderr: `${stderr}${error.message}` });
      },
    );
  });

/** Runs a command and returns its stdout; a failure carries its whole output. */
export async function sh(
  command: string,
  args: readonly string[],
  cwd: string,
  env: Record<string, string> = cleanEnv(),
): Promise<string> {
  const { code, stdout, stderr } = await tryRun(command, args, cwd, env);
  if (code !== 0) throw new Error(`${command} ${args.join(' ')} failed\n${stdout}\n${stderr}`);
  return stdout;
}
