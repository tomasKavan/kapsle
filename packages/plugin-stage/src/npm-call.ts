import { dirname, join } from 'node:path';
import { millis, type Clock } from '@kapsle/module-sdk';

import { NpmError } from './npm-error.js';
import type { NpmExit, NpmHost } from './npm-host.js';
import type { NpmRunOptions } from './npm-runner.js';

/** Runs npm in one generation. All runs of one `NpmCall` share its deadline (04 §9.3). */
export class NpmCall {
  private readonly due: number;

  constructor(
    private readonly host: NpmHost,
    private readonly clock: Clock,
    private readonly dir: string,
    private readonly opts: NpmRunOptions,
  ) {
    this.due = clock.now() + opts.deadlineMs;
  }

  /** The options that name the registry and the cache. */
  get source(): readonly string[] {
    const cache = join(dirname(this.dir), '.cache');
    return ['--registry', this.opts.registry, '--cache', cache];
  }

  /** @returns what npm printed to stdout */
  async run(args: readonly string[]): Promise<string> {
    const { execPath } = this.host;
    const child = this.host.start({
      file: execPath,
      args: [join(dirname(execPath), 'npm'), ...args],
      cwd: this.dir,
      env: this.environment(),
    });
    const exited = new AbortController();
    const left = millis(Math.max(0, this.due - this.clock.now()));
    const deadline = this.clock.sleep(left, exited.signal).then(
      () => {
        child.kill();
        return 'passed' as const;
      },
      () => 'met' as const, // aborted, because npm ended in time
    );
    const exit = await child.ended;
    exited.abort();
    if ((await deadline) === 'passed') {
      const limit = String(this.opts.deadlineMs);
      throw new NpmError('timeout', `npm did not end within ${limit} ms and was killed`);
    }
    return outputOf(exit);
  }

  private environment(): Readonly<Record<string, string>> {
    const path = this.host.env['PATH'];
    return {
      ...(path === undefined ? {} : { PATH: path }),
      HOME: this.dir,
      // Files that can never exist. They differ, because npm refuses one file for both.
      npm_config_userconfig: '/dev/null/user-npmrc',
      npm_config_globalconfig: '/dev/null/global-npmrc',
    };
  }
}

function outputOf(exit: NpmExit): string {
  if (exit.kind === 'not-started') throw new NpmError('npm-failed', exit.message);
  if (exit.code === 0) return exit.stdout;
  const message = exit.stderr.trim() || exit.stdout.trim();
  throw new NpmError('npm-failed', message || `npm ended with code ${String(exit.code)}`);
}
