import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { Value } from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkConfig } from './check-config.js';
import { startDaemon, type Daemon } from './daemon.js';
import { FakeRunnerFactory } from './testing/fake-runner-factory.js';
import { installModules } from './testing/module-fixtures.js';
import { revisionName, stateFiles, type StateFiles } from './testing/revision-fixtures.js';
import { at, HIDDEN, ref, refIn } from './testing/secret-fixtures.js';

type Entries = Readonly<Record<string, Readonly<Record<string, Value>>>>;

let root: string;
let builtInRoot: string;
let stateDir: string;
let configDir: string;
let files: StateFiles;
let stdout: string;
let fake: FakeRunnerFactory;
let daemons: Daemon[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'kapsle-revisions-'));
  builtInRoot = join(root, 'node_modules');
  stateDir = join(root, 'state');
  configDir = join(root, 'config');
  files = stateFiles(stateDir);
  await mkdir(stateDir);
  await mkdir(configDir);
  await installModules(builtInRoot, ['module-host', 'module-kv-store', 'module-main']);
  stdout = '';
  daemons = [];
});

afterEach(async () => {
  await Promise.all(daemons.map((daemon) => daemon.stop()));
  await rm(root, { recursive: true, force: true });
});

const installSecretModule = () => installModules(builtInRoot, ['module-secret']);

// JSON is YAML
const writeStatic = (config: Value = { main: { dynamicConfig: true } }): Promise<void> =>
  writeFile(join(configDir, 'config.yaml'), JSON.stringify(config));

async function start(): Promise<Daemon> {
  fake = new FakeRunnerFactory();
  const result = await startDaemon(
    {
      builtInRoot,
      stateDir,
      configDir,
      kapsleVersion: '1.4.0',
      runtime: { mode: 'user', override: join(root, 'run') },
    },
    {
      stdout: new Writable({
        write(chunk, _encoding, done) {
          stdout += String(chunk);
          done();
        },
      }),
      createRunnerFactory: () => fake,
    },
  );
  if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}`);
  daemons.push(result.daemon);
  return result.daemon;
}

const file = (revision: number, drivers: Entries): Value => ({ revision, drivers });

/** The dynamic file and the copy of its revision, as a write of `main` leaves them. */
async function written(revision: number, drivers: Entries, copy: Entries = drivers) {
  await files.writeDynamic(file(revision, drivers));
  await files.writeRevision(revision, file(revision, copy));
}

const secretEntry = (keys: Readonly<Record<string, Value>> = {}) => ({
  type: 'module-secret',
  ...keys,
});
const owned = (value: string, id = 'A') => ({ owner: `drivers.${id}`, value });

/** The configs the driver `id` got by `method`. */
const got = (id: string, method = 'configure'): Value[] =>
  fake.calls
    .filter((call) => call.kind === 'driver' && call.id === id && call.method === method)
    .map(({ args }) => args[0] ?? null);

const text = (path: string): Promise<string> => readFile(path, 'utf8');

/** Every file below the state directory with its content. */
async function snapshot(): Promise<Record<string, string>> {
  const names = await readdir(stateDir, { recursive: true });
  const found: [string, string][] = [];
  for (const name of names.sort()) {
    const path = join(stateDir, name);
    if ((await stat(path)).isFile()) found.push([name, await text(path)]);
  }
  return Object.fromEntries(found);
}

/** The files of the config only: the daemon may keep others in its state directory. */
async function configSnapshot(): Promise<Record<string, string>> {
  const all = await snapshot();
  return Object.fromEntries(Object.entries(all).filter(([name]) => name.startsWith('config')));
}

const driverOf = (content: Value, id: string): Value | undefined => at(content, 'drivers', id);

describe('secrets file at start and reload', () => {
  it('[02 §7] start and reload read the secrets file; an instance gets the value of its ref', async () => {
    await installSecretModule();
    await writeStatic();
    await written(5, { A: secretEntry({ password: ref('r1') }) });
    await files.writeSecrets({ r1: owned('first-pa55') });

    const daemon = await start();

    expect(got('A')).toEqual([expect.objectContaining({ password: 'first-pa55' })]);

    await files.writeSecrets({ r1: owned('second-pa55') });
    expect(await daemon.reload()).toMatchObject({ ok: true, issues: [] });

    expect(got('A', 'commitReload')).toEqual([
      expect.objectContaining({ password: 'second-pa55' }),
    ]);
  });

  it('[02 §7] `config check` reads the secrets file too, and writes nothing', async () => {
    await installSecretModule();
    await writeStatic();
    await written(5, { A: secretEntry({ password: ref('r1') }) });
    await files.writeSecrets({ r1: owned('first-pa55') });
    // a hand edit, which a start would take as a new revision
    await files.writeDynamic(
      file(5, {
        A: secretEntry({ password: ref('r1') }),
        B: secretEntry({ password: 'hand-pa55' }),
      }),
    );
    const before = await snapshot();

    const issues = await checkConfig({
      builtInRoot,
      stateDir,
      kapsleVersion: '1.4.0',
      files: { staticFile: join(configDir, 'config.yaml'), dynamicFile: files.dynamic },
      log: new FakeLogger(),
    });

    expect(issues.filter(({ path }) => path[1] === 'A')).toEqual([]);
    expect(await snapshot()).toEqual(before);
  });

  it('[03 §4] a secrets file that does not parse gives no values and is not written over', async () => {
    await installSecretModule();
    await writeStatic();
    await written(5, { A: secretEntry({ password: ref('r1') }) });
    const broken = 'r1: { owner: drivers.A, value: broken-pa55\n';
    await writeFile(files.secrets, broken);
    const before = await configSnapshot();

    const daemon = await start();

    expect(got('A')).toEqual([]);
    expect(stdout).toContain('sensitive-missing');
    await daemon.reload();
    expect(await configSnapshot()).toEqual(before);
    expect(stdout).not.toContain('broken-pa55');
  });

  it('[03 §4] a hand-typed password beside a broken secrets file: nothing is written or logged', async () => {
    await installSecretModule();
    await writeStatic();
    await written(5, { A: secretEntry() });
    await files.writeDynamic(file(5, { A: secretEntry({ password: 'hand-pa55' }) }));
    await writeFile(files.secrets, 'r1: { owner: drivers.A, value: broken-pa55\n');
    const before = await configSnapshot();

    await start();

    expect(await configSnapshot()).toEqual(before);
    expect(stdout).not.toContain('hand-pa55');
    expect(stdout).not.toContain('broken-pa55');
  });
});

describe('revisions at start and reload', () => {
  it.each([
    ['no copy at all', false],
    ['only the copy of the revision before', true],
  ])(
    '[03 §5.2] a missing newest copy (%s) is written at startup, with no new revision',
    async (_what, older) => {
      await installSecretModule();
      await writeStatic();
      await files.writeDynamic(file(5, { A: secretEntry({ host: 'nas' }) }));
      if (older) await files.writeRevision(4, file(4, { A: secretEntry({ host: 'old' }) }));
      const before = await text(files.dynamic);

      await start();

      expect(await files.readRevision(5)).toMatchObject({
        drivers: { A: { type: 'module-secret', host: 'nas' } },
      });
      expect(await text(files.dynamic)).toBe(before);
    },
  );

  it('[03 §8] an unchanged file, also with `hidden` values, makes no new revision', async () => {
    await installSecretModule();
    await writeStatic();
    const gone = { type: 'module-gone', host: 'nas', password: 'hand-pa55' };
    // written while its plugin was there, which is gone now
    const removed = { type: 'module-removed', host: 'nas' };
    await written(
      5,
      { A: secretEntry({ password: ref('r1') }), B: gone, C: removed },
      {
        A: secretEntry({ password: ref('r1') }),
        B: { type: 'module-gone', host: HIDDEN, password: HIDDEN },
        C: removed,
      },
    );
    await files.writeSecrets({ r1: owned('first-pa55') });
    const before = await configSnapshot();

    const daemon = await start();
    await daemon.reload();

    expect(got('A')).toEqual([expect.objectContaining({ password: 'first-pa55' })]);
    expect(await configSnapshot()).toEqual(before);
  });

  it('[03 §5.1] a change of comments or key order only makes no new revision', async () => {
    await installSecretModule();
    await writeStatic();
    await written(5, { A: secretEntry({ host: 'nas', password: ref('r1') }) });
    await files.writeSecrets({ r1: owned('first-pa55') });
    await writeFile(
      files.dynamic,
      '# mine\ndrivers:\n  A: { password: { $secret: r1 }, host: nas, type: module-secret }\nrevision: 5\n',
    );
    const before = await configSnapshot();

    const daemon = await start();
    await daemon.reload();

    expect(got('A')).toEqual([expect.objectContaining({ password: 'first-pa55' })]);
    expect(await configSnapshot()).toEqual(before);
  });

  it('[03 §5.1] a hand edit makes a new revision at start', async () => {
    await installSecretModule();
    await writeStatic();
    await written(5, { A: secretEntry({ host: 'nas' }) });
    await files.writeDynamic(file(5, { A: secretEntry({ host: 'edited' }) }));
    const copy5 = await text(files.revision(5));

    await start();

    const edited = { A: { type: 'module-secret', host: 'edited' } };
    expect(await files.readDynamic()).toEqual(file(6, edited));
    expect(await files.readRevision(6)).toMatchObject({ revision: 6, drivers: edited });
    expect(await text(files.revision(5))).toBe(copy5);
    expect(await text(files.dynamic)).toMatch(/^(#.*\n)*#.*kapsle/i);
  });

  it('[03 §5.1] a hand edit makes a new revision at reload', async () => {
    await installSecretModule();
    await writeStatic();
    await written(5, { A: secretEntry({ host: 'nas' }) });
    const daemon = await start();
    await files.writeDynamic(file(5, { A: secretEntry({ host: 'edited' }) }));

    expect(await daemon.reload()).toMatchObject({ ok: true });

    expect(await files.readDynamic()).toMatchObject({ revision: 6 });
    expect(await files.readRevision(6)).toMatchObject({ drivers: { A: { host: 'edited' } } });
    expect(got('A', 'commitReload')).toEqual([expect.objectContaining({ host: 'edited' })]);
  });

  it('[03 §5.1] a hand edit is stored also when the checks reject the reload', async () => {
    await installSecretModule();
    await writeStatic();
    await written(5, { A: secretEntry() });
    const daemon = await start();
    await files.writeDynamic(file(5, { A: secretEntry(), B: { type: 'module-gone' } }));

    expect(await daemon.reload()).toMatchObject({ ok: false });

    expect(await files.readDynamic()).toMatchObject({ revision: 6 });
    expect(await files.revisionNames()).toEqual([revisionName(5), revisionName(6)]);
  });

  it('[03 §5.1] a plain `sensitive` value moves to the secrets file, nested too', async () => {
    await installSecretModule();
    await writeStatic();
    await written(5, { A: secretEntry() });
    await files.writeDynamic(
      file(5, {
        A: secretEntry({
          password: 'top-pa55',
          net: { password: 'net-pa55' },
          list: [{ password: 'item-pa55' }],
        }),
      }),
    );

    await start();

    const entry = driverOf(await files.readDynamic(), 'A');
    const refs = [
      refIn(at(entry, 'password')),
      refIn(at(entry, 'net', 'password')),
      refIn(at(entry, 'list', 0, 'password')),
    ];
    const secrets = await files.readSecrets();
    expect(refs.map((name) => secrets[name])).toEqual([
      owned('top-pa55'),
      owned('net-pa55'),
      owned('item-pa55'),
    ]);
    expect((await stat(files.secrets)).mode & 0o777).toBe(0o600);
    expect(driverOf(await files.readRevision(6), 'A')).toEqual(entry);
    expect(got('A')).toEqual([expect.objectContaining({ password: 'top-pa55' })]);
    for (const value of ['top-pa55', 'net-pa55', 'item-pa55']) {
      expect(await text(files.dynamic)).not.toContain(value);
      expect(await text(files.revision(6))).not.toContain(value);
      expect(stdout).not.toContain(value);
    }
  });

  it('[03 §8] once the plugin is back, a hand-typed password gets a new revision and a ref', async () => {
    await writeStatic();
    const typed = secretEntry({ password: 'hand-pa55' });
    await written(5, { A: typed }, { A: secretEntry({ password: HIDDEN }) });
    const without = await start();
    await without.stop();
    daemons = [];
    expect(await files.readDynamic()).toMatchObject({ revision: 5 });
    await installSecretModule();

    await start();

    const content = await files.readDynamic();
    expect(content).toMatchObject({ revision: 6 });
    const name = refIn(at(driverOf(content, 'A'), 'password'));
    expect((await files.readSecrets())[name]).toEqual(owned('hand-pa55'));
    expect(got('A')).toEqual([expect.objectContaining({ password: 'hand-pa55' })]);
    expect(await text(files.revision(6))).not.toContain('hand-pa55');
    expect(stdout).not.toContain('hand-pa55');
  });

  it('[03 §4] a value no schema describes stays in the dynamic file and is `hidden` in the copy', async () => {
    await writeStatic();
    await written(5, {});
    const gone = { type: 'module-gone', password: 'hand-pa55' };
    await files.writeDynamic(file(5, { A: gone }));

    await start();

    expect(await files.readDynamic()).toEqual(file(6, { A: gone }));
    expect(driverOf(await files.readRevision(6), 'A')).toEqual({
      type: 'module-gone',
      password: HIDDEN,
    });
    expect(await text(files.revision(6))).not.toContain('hand-pa55');
    expect(stdout).not.toContain('hand-pa55');
  });

  it('[02 §7] a left-out entry stays in the file that is written back', async () => {
    await installSecretModule();
    await writeStatic();
    await written(5, {});
    const invalid = secretEntry({ host: 7 });
    await files.writeDynamic(file(5, { A: secretEntry(), BAD: invalid }));

    await start();

    expect(got('BAD')).toEqual([]);
    expect(await files.readDynamic()).toEqual(file(6, { A: secretEntry(), BAD: invalid }));
  });

  it('[03 §3.3] an old revision copied over the file gets a number above the newest copy', async () => {
    await installSecretModule();
    await writeStatic();
    for (const number of [3, 4]) {
      await files.writeRevision(
        number,
        file(number, { A: secretEntry({ host: `h${String(number)}` }) }),
      );
    }
    await written(5, { A: secretEntry({ host: 'h5' }) });
    const copies = async () => Promise.all([3, 4, 5].map((number) => text(files.revision(number))));
    const before = await copies();
    await writeFile(files.dynamic, await text(files.revision(3)));

    await start();

    expect(await files.readDynamic()).toEqual(file(6, { A: secretEntry({ host: 'h3' }) }));
    expect(await files.readRevision(6)).toMatchObject({ drivers: { A: { host: 'h3' } } });
    expect(await copies()).toEqual(before);
  });

  it.each([
    ['not a whole number', 5.5],
    ['above uint32', 2 ** 32],
  ])(
    '[03 §5.1] a hand edit with a `revision` %s gets the number above the newest copy',
    async (_what, typed) => {
      await installSecretModule();
      await writeStatic();
      await written(5, { A: secretEntry({ host: 'nas' }) });
      await files.writeDynamic(file(typed, { A: secretEntry({ host: 'edited' }) }));
      const copy5 = await text(files.revision(5));

      await start();

      const edited = { A: { type: 'module-secret', host: 'edited' } };
      expect(await files.revisionNames()).toEqual([revisionName(5), revisionName(6)]);
      expect(await files.readDynamic()).toEqual(file(6, edited));
      expect(await files.readRevision(6)).toMatchObject({ revision: 6, drivers: edited });
      expect(await text(files.revision(5))).toBe(copy5);
    },
  );

  it('[02 §7.1] a lower keepRevisions of a reload is the one used by the next pruning', async () => {
    await installSecretModule();
    await writeStatic();
    for (const number of [1, 2, 3, 4]) await files.writeRevision(number, file(number, {}));
    await written(5, { A: secretEntry() });
    const daemon = await start();
    await writeStatic({ main: { dynamicConfig: true, keepRevisions: 2 } });
    await daemon.reload();
    await files.writeDynamic(file(5, { A: secretEntry({ host: 'edited' }) }));

    await daemon.reload();

    expect(await files.revisionNames()).toEqual([revisionName(5), revisionName(6)]);
  });

  it('[02 §7] a dynamic file that does not parse is not written over; no new revision', async () => {
    await writeStatic();
    await written(5, {});
    await writeFile(files.dynamic, 'drivers: { A: {\n');
    const before = await configSnapshot();

    const daemon = await start();
    await daemon.reload();

    expect(await configSnapshot()).toEqual(before);
  });
});

describe('what is never written', () => {
  it('[02 §4] `dynamicConfig` off: no file is read or written', async () => {
    await writeStatic({});
    await writeFile(files.dynamic, 'drivers: { A: {\n');
    await writeFile(files.secrets, 'r1: {\n');
    const before = await configSnapshot();

    const daemon = await start();

    expect(await daemon.reload()).toEqual({ ok: true, issues: [] });
    expect(await configSnapshot()).toEqual(before);
  });

  it('[02 §7] no dynamic file: nothing is written', async () => {
    await writeStatic();

    const daemon = await start();
    await daemon.reload();

    expect(await configSnapshot()).toEqual({});
  });

  it('[02 §4] static entries are never moved or written; the static file is untouched', async () => {
    await installSecretModule();
    await writeStatic({
      main: { dynamicConfig: true },
      drivers: { S: secretEntry({ password: 'static-pa55' }) },
    });
    const staticFile = join(configDir, 'config.yaml');
    const before = await text(staticFile);
    await written(5, {});
    await files.writeDynamic(file(5, { A: secretEntry({ password: 'hand-pa55' }) }));

    await start();

    expect(await text(staticFile)).toBe(before);
    expect(got('S')).toEqual([expect.objectContaining({ password: 'static-pa55' })]);
    expect(Object.values(await files.readSecrets())).toEqual([owned('hand-pa55')]);
    expect(Object.keys(at(await files.readDynamic(), 'drivers') ?? {})).toEqual(['A']);
    expect(Object.keys(at(await files.readRevision(6), 'drivers') ?? {})).toEqual(['A']);
    expect(stdout).not.toContain('static-pa55');
  });
});
