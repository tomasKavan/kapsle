import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkConfig } from './check-config.js';
import * as entry from './index.js';
import { causes, createConfigDir, type ConfigDir } from './testing/config-fixtures.js';
import { createGenerationFixture, type GenerationFixture } from './testing/generation-fixtures.js';
import { installModules } from './testing/module-fixtures.js';
import {
  block,
  createPluginRootFixture,
  type PluginRootFixture,
} from './testing/plugin-root-fixtures.js';

const NEXT = { name: '@acme/kapsle-next', version: '1.0.0', integrity: 'sha512-next' };

let roots: PluginRootFixture;
let generations: GenerationFixture;
let config: ConfigDir;

beforeEach(async () => {
  roots = await createPluginRootFixture();
  generations = await createGenerationFixture(roots.stateDir);
  config = await createConfigDir();
  await installModules(roots.input().builtInRoot, ['module-host', 'module-kv-store', 'module-ok']);
});
afterEach(async () => {
  await roots.remove();
  await config.remove();
});

const check = () => checkConfig({ ...roots.input(), files: config.files, log: new FakeLogger() });

/** Stages `next` with a package whose driver `acme.next` must never be instantiated. */
async function stageNext(accepted = true): Promise<void> {
  await generations.generation('gen-0008', {
    packages: [NEXT],
    ...(accepted ? {} : { staged: null }),
  });
  await roots.addToGeneration(
    'gen-0008',
    NEXT.name,
    block({
      namespaces: ['acme'],
      contributes: [{ kind: 'driver', id: 'acme.next', path: './dist/index.js' }],
    }),
  );
  const dist = join(roots.pluginsDir, 'gen-0008', 'node_modules', NEXT.name, 'dist');
  await mkdir(dist, { recursive: true });
  await writeFile(
    join(dist, 'index.js'),
    `export default ({ Values }) => ({
      meta: { label: { en: 'Next' } },
      config: Values.struct({}),
      isConfigEqual: () => true,
      createInstance: () => { throw new Error('config check spawns nothing'); },
    });`,
  );
  await roots.link('next', 'gen-0008');
}

const USES_NEXT = 'drivers:\n  A: { type: acme.next }\n';
const rule = (path: readonly string[], name: string) => ({ path, code: 'rule', rule: name });

describe('`config check`', () => {
  it('[02 §7] a valid config has no issue', async () => {
    await config.writeStatic('drivers:\n  A: { type: module-ok, name: a }\n');

    expect(await check()).toEqual([]);
  });

  it('[02 §7] `checkConfig` is exported by the package', () => {
    expect(entry.checkConfig).toBeTypeOf('function');
  });

  it('[02 §10.3] with a staged `next`, a type only `next` has passes', async () => {
    await stageNext();
    await config.writeStatic(USES_NEXT);

    expect(await check()).toEqual([]);
  });

  it('[02 §10.3] a `next` that would be refused is not used', async () => {
    await stageNext(false);
    await config.writeStatic(USES_NEXT);

    expect(causes(await check())).toEqual([rule(['drivers', 'A', 'type'], 'unknown-type')]);
  });

  it.each([true, false])(
    '[02 §10.3] `next` stays staged and nothing on disk changes (accepted: %s)',
    async (accepted) => {
      await stageNext(accepted);
      await config.writeStatic(USES_NEXT);
      const before = await generations.snapshot();

      await check();

      expect(await generations.target('next')).toBe('gen-0008');
      expect(await generations.snapshot()).toEqual(before);
    },
  );

  it('[02 §10.3] returns the issue of a bad config', async () => {
    await config.writeStatic('drivers:\n  A: { type: module-ok, name: forbidden }\n');

    expect(causes(await check())).toEqual([rule(['drivers', 'A', 'name'], 'name-forbidden')]);
  });

  it('[02 §10.3] returns the issue of a serial line in a `worker_thread`', async () => {
    await config.writeStatic(
      'drivers:\n  A: { type: module-ok, name: a, run: worker_thread, resource: "serial:/dev/ttyUSB0" }\n',
    );

    expect(await check()).toEqual([
      {
        ...rule(['drivers', 'A', 'run'], 'serial-needs-process'),
        message: { en: 'A serial line needs `run: child_process`' },
      },
    ]);
  });

  it('[02 §7] returns the issue of a static file that does not parse', async () => {
    await config.writeStatic('drivers: [');

    expect(causes(await check())).toEqual([{ path: ['static'], code: 'type' }]);
  });

  it('[02 §7] returns the skeleton issues of a static file', async () => {
    await config.writeStatic('drivers:\n  A: { run: worker_thread }\n');

    expect(causes(await check())).toEqual([{ path: ['drivers', 'A', 'type'], code: 'required' }]);
  });

  it('[02 §7] returns the issue of a dynamic file that does not parse', async () => {
    await config.writeStatic('main: { dynamicConfig: true }\n');
    await config.writeDynamic('drivers: [');

    expect(causes(await check())).toEqual([{ path: ['dynamic'], code: 'type' }]);
  });

  it('[02 §7] returns the issues of steps 3 to 5 of a dynamic file together', async () => {
    await config.writeStatic('main: { dynamicConfig: true }\n');
    await config.writeDynamic(`
drivers:
  HEAD: { run: worker_thread }
  BODY: { type: module-ok }
  LINK: { type: module-ok, name: link, peers: [NOPE] }
`);

    expect(causes(await check())).toEqual([
      { path: ['drivers', 'BODY', 'name'], code: 'required' },
      { path: ['drivers', 'HEAD', 'type'], code: 'required' },
      rule(['drivers', 'LINK'], 'unknown-link'),
    ]);
  });

  it.each([
    [
      'a bad body',
      'main: { dynamicConfig: true, bootstrap: { enabled: auto, listen: { port: 0 } } }\n',
      { path: ['main', 'bootstrap', 'listen', 'port'] },
    ],
    [
      'no `dynamicConfig`',
      'main: { bootstrap: { enabled: auto, listen: {} } }\n',
      { path: ['main', 'bootstrap'], rule: 'bootstrap-needs-dynamic' },
    ],
  ])('[02 §7] returns the issue of `bootstrap` with %s', async (_what, text, issue) => {
    await installModules(roots.input().builtInRoot, ['module-main', 'module-bootstrap']);
    await config.writeStatic(text);

    expect(await check()).toMatchObject([issue]);
  });

  it('[02 §7] returns the issues of both files', async () => {
    await config.writeStatic(
      'main: { dynamicConfig: true }\napis:\n  ws: { type: module-ok, name: ws, drivers: [NOPE] }\n',
    );
    await config.writeDynamic('drivers:\n  B: { type: module-gone }\n');

    expect(causes(await check())).toEqual([
      rule(['apis', 'ws'], 'unknown-link'),
      rule(['drivers', 'B', 'type'], 'unknown-type'),
    ]);
  });
});
