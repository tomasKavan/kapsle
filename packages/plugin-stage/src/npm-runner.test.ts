import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { millis } from '@kapsle/module-sdk';
import { FakeClock } from '@kapsle/module-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createNpmRunner } from './create-npm-runner.js';
import { NpmError } from './npm-error.js';
import type { NpmChild, NpmCommand, NpmExit, NpmHost } from './npm-host.js';
import type { NpmRunner } from './npm-runner.js';

const REGISTRY = 'https://registry.test';
const OPTS = { registry: REGISTRY, deadlineMs: 5000 };

/** A package as npm records it: `saved` in the dependencies, the rest in the lock. */
interface Recorded {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
  readonly saved: string;
}
const WM3F: Recorded = {
  name: '@acme/kapsle-wm3f',
  version: '1.4.2',
  integrity: 'sha512-wm3f',
  saved: '^1.4.2',
};
const SOLAR: Recorded = {
  name: 'solar-profiles',
  version: '2.1.0',
  integrity: 'sha512-solar',
  saved: '^2.1.0',
};

const exited = (code: number | null, stdout = '', stderr = ''): NpmExit => ({
  kind: 'exited',
  code,
  stdout,
  stderr,
});

/** What npm 11 prints for a package the registry does not know. */
const E404 = 'npm error code E404\nnpm error 404 Not Found - GET https://registry.test/nobody\n';

/** Writes the generation as npm leaves it when its direct dependencies are `packages`. */
function record(dir: string, packages: readonly Recorded[]): void {
  const dependencies = Object.fromEntries(packages.map((p) => [p.name, p.saved]));
  const locked = Object.fromEntries(
    packages.map(({ name, version, integrity }) => [
      `node_modules/${name}`,
      { version, integrity },
    ]),
  );
  const lock = { name: 'gen', lockfileVersion: 3, requires: true };
  const write = (file: string, content: object): void => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), JSON.stringify(content));
  };
  write('package.json', { private: true, dependencies });
  write('package-lock.json', { ...lock, packages: { '': { dependencies }, ...locked } });
  write('node_modules/.package-lock.json', { ...lock, packages: locked });
  for (const { name, version } of packages) {
    write(`node_modules/${name}/package.json`, { name, version });
  }
}

/** A promise the test settles by hand. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let settle: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, resolve: (value) => settle?.(value) };
}

type Op = 'install' | 'uninstall' | 'view';
/** `hangs`: the child runs until it is killed. */
type Answer = NpmExit | Promise<NpmExit> | 'hangs';

/** The process boundary, scripted: each kind of npm run gives the answer the test set for it. */
class FakeNpmHost implements NpmHost {
  readonly execPath = '/opt/node/bin/node';
  readonly env = {
    PATH: '/usr/local/bin:/usr/bin',
    HOME: '/home/kapsle',
    NODE_OPTIONS: '--require /tmp/evil.js',
    npm_config_registry: 'https://evil.test',
    npm_config_userconfig: '/home/kapsle/.npmrc',
    NPM_CONFIG_GLOBALCONFIG: '/etc/npmrc',
    KAPSLE_SECRET: 'secret',
  };
  readonly commands: NpmCommand[] = [];
  /** The runs that were killed. */
  readonly killed: string[] = [];
  readonly answers: Record<Op, (command: NpmCommand) => Answer> = {
    install: () => exited(0),
    uninstall: () => exited(0),
    view: () => exited(0, '"acme-bot"\n'),
  };
  private readonly waiting: { op: Op; wake: () => void }[] = [];

  /** The next install leaves the generation with `packages`. */
  installs(...packages: readonly Recorded[]): void {
    this.answers.install = ({ cwd }) => {
      record(cwd, packages);
      return exited(0, '\nadded 1 package in 176ms\n');
    };
  }

  start(command: NpmCommand): NpmChild {
    this.commands.push(command);
    const op = command.args[1];
    if (op !== 'install' && op !== 'uninstall' && op !== 'view') {
      throw new Error(`not a run of the design: ${command.args.join(' ')}`);
    }
    const { promise: gone, resolve } = deferred<NpmExit>();
    const answer = this.answers[op](command);
    for (const { wake } of this.waiting.filter((w) => w.op === op)) wake();
    return {
      ended: answer === 'hangs' ? gone : Promise.race([answer, gone]),
      kill: () => {
        this.killed.push(op);
        resolve(exited(null));
      },
    };
  }

  /** Settles once a run of `op` has started; rejects when `outcome` does before. */
  async started(op: Op, outcome: Promise<unknown>): Promise<void> {
    if (this.commands.some(({ args }) => args[1] === op)) return;
    const { promise, resolve } = deferred<undefined>();
    this.waiting.push({
      op,
      wake: () => {
        resolve(undefined);
      },
    });
    await Promise.race([
      promise,
      outcome.then(() => {
        throw new Error(`the call ended before npm ${op} was started`);
      }),
    ]);
  }

  of(op: Op): readonly NpmCommand[] {
    return this.commands.filter(({ args }) => args[1] === op);
  }
}

let root: string;
let pluginsDir: string;
let dir: string;
let host: FakeNpmHost;
let clock: FakeClock;
let runner: NpmRunner;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'kapsle-npm-runner-'));
  pluginsDir = join(root, 'plugins');
  dir = join(pluginsDir, '.building-0008');
  await mkdir(dir, { recursive: true });
  record(dir, []);
  host = new FakeNpmHost();
  clock = new FakeClock();
  runner = createNpmRunner({ host, clock });
});
afterEach(() => rm(root, { recursive: true, force: true }));

/** The flags of `install` and `uninstall`, in the order of the design. */
const flags = (): string[] => [
  '--omit=dev',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  '--no-update-notifier',
  '--registry',
  REGISTRY,
  '--cache',
  join(pluginsDir, '.cache'),
];

/** What a call that must fail rejected with. */
async function failure(call: Promise<unknown>): Promise<NpmError> {
  const error: unknown = await call.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof NpmError)) throw new Error(`not an NpmError: ${String(error)}`);
  return error;
}

describe('[04 §9.3] the npm command', () => {
  it('[04 §9.3] install: `npm install` with every flag, the registry of the call, the spec', async () => {
    host.installs(WM3F);

    await runner.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS);

    expect(host.of('install').map(({ args }) => args.slice(1))).toEqual([
      ['install', ...flags(), '--', '@acme/kapsle-wm3f@1.4.2'],
    ]);
  });

  it('[04 §9.3] install: the cache is `.cache` in the user root, beside the generation', async () => {
    host.installs(WM3F);

    await runner.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS);

    const args = host.of('install')[0]?.args ?? [];
    expect(args[args.indexOf('--cache') + 1]).toBe(join(root, 'plugins', '.cache'));
  });

  it.each(['-g', '--registry=https://evil.test', 'x@1.0.0; rm -rf /', '$(id)', 'a b'])(
    '[04 §9.3] the spec `%s` is one argument, the last, after `--`',
    async (spec) => {
      host.installs(WM3F);

      // Whether such a spec is refused later is not the point here.
      await runner.install(spec, dir, OPTS).catch(() => undefined);
      await runner.remove(spec, dir, OPTS).catch(() => undefined);

      expect(host.of('install')[0]?.args.slice(-2)).toEqual(['--', spec]);
      expect(host.of('uninstall')[0]?.args.slice(-2)).toEqual(['--', spec]);
    },
  );

  it('[04 §9.3] remove: `npm uninstall` with the same flags, the name after `--`', async () => {
    record(dir, [WM3F, SOLAR]);

    await runner.remove('@acme/kapsle-wm3f', dir, OPTS);

    expect(host.commands.map(({ args }) => args.slice(1))).toEqual([
      ['uninstall', ...flags(), '--', '@acme/kapsle-wm3f'],
    ]);
  });

  it('[04 §9.3] every run is the `npm` beside the running Node, in the generation', async () => {
    host.installs(WM3F);

    await runner.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS);
    await runner.remove('@acme/kapsle-wm3f', dir, OPTS);

    expect(host.commands.map(({ file, args, cwd }) => [file, args[0], args[1], cwd])).toEqual([
      ['/opt/node/bin/node', '/opt/node/bin/npm', 'install', dir],
      ['/opt/node/bin/node', '/opt/node/bin/npm', 'view', dir],
      ['/opt/node/bin/node', '/opt/node/bin/npm', 'uninstall', dir],
    ]);
  });
});

describe('[04 §9.3] the environment of npm', () => {
  /** The environments of an install, its lookup and a removal. */
  async function environments(): Promise<Readonly<Record<string, string>>[]> {
    host.installs(WM3F);
    await runner.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS);
    await runner.remove('@acme/kapsle-wm3f', dir, OPTS);
    expect(host.commands).toHaveLength(3);
    return host.commands.map(({ env }) => env);
  }

  it('[04 §9.3] it has the `PATH` of the daemon and a `HOME` inside the generation', async () => {
    for (const env of await environments()) {
      expect(env['PATH']).toContain(host.env.PATH);
      const home = relative(dir, env['HOME'] ?? '/');
      expect(home.startsWith('..') || isAbsolute(home), `HOME ${String(env['HOME'])}`).toBe(false);
    }
  });

  it('[04 §9.3] the user and global npmrc are off, nothing else of the daemon is passed', async () => {
    for (const env of await environments()) {
      const byName = Object.fromEntries(
        Object.entries(env).map(([name, value]) => [name.toLowerCase(), value]),
      );
      expect(Object.keys(byName).sort()).toEqual([
        'home',
        'npm_config_globalconfig',
        'npm_config_userconfig',
        'path',
      ]);
      expect(byName['npm_config_userconfig']).not.toBe(host.env.npm_config_userconfig);
      expect(byName['npm_config_globalconfig']).not.toBe(host.env.NPM_CONFIG_GLOBALCONFIG);
    }
  });
});

describe('[04 §9.3] what an install answers', () => {
  it('[04 §9.3] name, version and integrity of the package, and its publisher', async () => {
    host.installs(WM3F);

    expect(await runner.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS)).toEqual({
      name: '@acme/kapsle-wm3f',
      version: '1.4.2',
      integrity: 'sha512-wm3f',
      publisher: 'acme-bot',
    });
  });

  it('[04 §9.3] the package just installed, when the generation holds others', async () => {
    record(dir, [SOLAR]);
    host.installs(WM3F, SOLAR);

    expect(await runner.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS)).toMatchObject({
      name: '@acme/kapsle-wm3f',
      version: '1.4.2',
      integrity: 'sha512-wm3f',
    });
  });

  it('[04 §9.3] the new version, when the generation held an older one', async () => {
    record(dir, [{ ...WM3F, version: '1.4.1', integrity: 'sha512-old', saved: '^1.4.1' }, SOLAR]);
    host.installs(WM3F, SOLAR);

    expect(await runner.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS)).toMatchObject({
      version: '1.4.2',
      integrity: 'sha512-wm3f',
    });
  });

  it('[04 §9.2] the package of a `.tgz`, when the lock before it has no root entry', async () => {
    // What npm leaves after the removal of the only package.
    writeFileSync(join(dir, 'package.json'), '{"private":true}');
    writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion":3,"packages":{}}');
    host.installs({ ...WM3F, saved: 'file:upload.tgz' });

    expect(await runner.install(join(dir, 'upload.tgz'), dir, OPTS)).toEqual({
      name: '@acme/kapsle-wm3f',
      version: '1.4.2',
      integrity: 'sha512-wm3f',
    });
  });

  it('[04 §9.3] the package of this `.tgz`, when an earlier upload had the same file name', async () => {
    const earlier = { ...WM3F, saved: 'file:upload.tgz' };
    const added = { ...SOLAR, saved: 'file:upload.tgz' };
    record(dir, [earlier]);
    host.installs(earlier, added);

    expect(await runner.install(join(dir, 'upload.tgz'), dir, OPTS)).toEqual({
      name: 'solar-profiles',
      version: '2.1.0',
      integrity: 'sha512-solar',
    });
  });
});

describe('[04 §9.3] the publisher', () => {
  it.each(['@acme/kapsle-wm3f@1.4.2', '@acme/kapsle-wm3f@^1.0.0'])(
    '[04 §9.3] `%s` is looked up by the resolved version, with the same registry and cache',
    async (spec) => {
      host.installs(WM3F);

      const answer = await runner.install(spec, dir, OPTS);

      expect(answer.publisher).toBe('acme-bot');
      expect(host.of('view').map(({ args }) => args.slice(1))).toEqual([
        [
          'view',
          '@acme/kapsle-wm3f@1.4.2',
          '_npmUser.name',
          '--json',
          '--registry',
          REGISTRY,
          '--cache',
          join(pluginsDir, '.cache'),
        ],
      ]);
    },
  );

  it('[04 §9.3] it is absent when the registry names none', async () => {
    host.installs(WM3F);
    host.answers.view = () => exited(0);

    const answer = await runner.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS);

    expect(answer).toMatchObject({ name: '@acme/kapsle-wm3f' });
    expect(answer).not.toHaveProperty('publisher');
  });

  it.each([
    ['a `.tgz`', () => join(dir, 'upload.tgz'), 'file:upload.tgz'],
    ['a `file:` source', () => 'file:/opt/pkgs/wm3f.tgz', 'file:../../../opt/pkgs/wm3f.tgz'],
  ])('[04 §9.3] it is absent for %s, and nothing is looked up', async (_what, spec, saved) => {
    host.installs({ ...WM3F, saved });

    const answer = await runner.install(spec(), dir, OPTS);

    expect(answer).toMatchObject({ name: '@acme/kapsle-wm3f', version: '1.4.2' });
    expect(answer).not.toHaveProperty('publisher');
    expect(host.of('view')).toEqual([]);
  });

  it('[04 §9.3] a failed lookup is `npm-failed`, not an absent publisher', async () => {
    host.installs(WM3F);
    host.answers.view = () => exited(1, '{"error":{"code":"E404","summary":"Not Found"}}', E404);

    const error = await failure(runner.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS));

    expect(error.kind).toBe('npm-failed');
    expect(error.message).toContain('Not Found');
  });

  it.each(['<html>proxy</html>', '{"name":"acme-bot"}', '["acme-bot","other"]', '42'])(
    '[04 §9.3] the answer `%s` is `npm-failed`',
    async (stdout) => {
      host.installs(WM3F);
      host.answers.view = () => exited(0, stdout);

      const error = await failure(runner.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS));

      expect(error.kind).toBe('npm-failed');
    },
  );
});

describe('[04 §9.3] a failure of npm', () => {
  it.each([1, 254, null])(
    '[03 §2.5] install: exit code %s is `npm-failed` with the message of npm',
    async (code) => {
      host.answers.install = () => exited(code, '', E404);

      const error = await failure(runner.install('nobody@1.0.0', dir, OPTS));

      expect(error.kind).toBe('npm-failed');
      expect(error.message).toContain('404 Not Found - GET https://registry.test/nobody');
      expect(host.of('view')).toEqual([]);
    },
  );

  it('[03 §2.5] remove: a non-zero exit is `npm-failed` with the message of npm', async () => {
    host.answers.uninstall = () => exited(1, '', 'npm error code EACCES\nnpm error denied\n');

    const error = await failure(runner.remove('solar-profiles', dir, OPTS));

    expect(error.kind).toBe('npm-failed');
    expect(error.message).toContain('EACCES');
  });

  it('[04 §9.3] npm that cannot be started is `npm-failed`', async () => {
    const notStarted: NpmExit = { kind: 'not-started', message: 'spawn ENOENT' };
    host.answers.install = () => notStarted;
    host.answers.uninstall = () => notStarted;

    for (const error of [
      await failure(runner.install('solar-profiles@2.1.0', dir, OPTS)),
      await failure(runner.remove('solar-profiles', dir, OPTS)),
    ]) {
      expect(error.kind).toBe('npm-failed');
      expect(error.message).toContain('ENOENT');
    }
  });
});

describe('[04 §9.3] the deadline', () => {
  it('[04 §9.3] install: the child is killed at the deadline, not before: `timeout`', async () => {
    host.answers.install = () => 'hangs';
    const failed = failure(runner.install('solar-profiles@2.1.0', dir, OPTS));
    await host.started('install', failed);

    await clock.advance(millis(OPTS.deadlineMs - 1));
    expect(host.killed).toEqual([]);
    await clock.advance(millis(1));

    expect((await failed).kind).toBe('timeout');
    expect(host.killed).toEqual(['install']);
    expect(host.of('view')).toEqual([]);
  });

  it('[04 §9.3] install: the lookup of the publisher shares the deadline of the call', async () => {
    const npm = deferred<NpmExit>();
    host.answers.install = () => npm.promise;
    host.answers.view = () => 'hangs';
    const failed = failure(runner.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS));
    await host.started('install', failed);
    await clock.advance(millis(4000));
    record(dir, [WM3F]);
    npm.resolve(exited(0));
    await host.started('view', failed);

    await clock.advance(millis(999));
    expect(host.killed).toEqual([]);
    await clock.advance(millis(1));

    expect((await failed).kind).toBe('timeout');
    expect(host.killed).toEqual(['view']);
  });

  it('[04 §9.3] remove: the child is killed at the deadline, not before: `timeout`', async () => {
    host.answers.uninstall = () => 'hangs';
    const failed = failure(runner.remove('solar-profiles', dir, OPTS));
    await host.started('uninstall', failed);

    await clock.advance(millis(OPTS.deadlineMs - 1));
    expect(host.killed).toEqual([]);
    await clock.advance(millis(1));

    expect((await failed).kind).toBe('timeout');
    expect(host.killed).toEqual(['uninstall']);
  });

  it('[04 §9.3] a call that ends in time kills nothing and leaves no timer', async () => {
    host.installs(WM3F);

    await runner.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS);
    await runner.remove('@acme/kapsle-wm3f', dir, OPTS);

    expect(host.killed).toEqual([]);
    expect(clock.pending).toBe(0);
  });
});
