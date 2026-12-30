import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { createNpmRunner } from '@kapsle/plugin-stage';
import { npmRunnerContract } from '@kapsle/plugin-stage/testing/contract';
import { describe, onTestFinished, vi } from 'vitest';

import { createE2eContext } from '../../harness/context.js';
import { pack, startRegistry, type Manifest } from '../../harness/npm-registry.js';

// Every run of `npm` is a real process.
vi.setConfig({ testTimeout: 60_000 });

/** The `package.json` in `files`: the registry answers its dependency lists. */
function manifestOf(
  name: string,
  version: string,
  files: Readonly<Record<string, string>>,
): Manifest {
  const json: unknown = JSON.parse(files['package.json'] ?? '{}');
  if (typeof json !== 'object' || json === null) throw new Error('package.json is not an object');
  return { ...json, name, version };
}

describe('[04 §11] the real `npm`', () => {
  npmRunnerContract(async () => {
    const ctx = await createE2eContext();
    onTestFinished(() => ctx.dispose());
    const registry = await startRegistry(ctx.dir);
    const dir = path.join(ctx.dir, 'plugins', 'gen-0001');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'package.json'), '{"private":true}');
    return {
      runner: createNpmRunner(),
      dir,
      opts: { registry: registry.url, deadlineMs: 50_000 },
      publish: ({ name, version, files, publisher }) =>
        registry.publish(manifestOf(name, version, files), publisher, files),
      pack: async ({ name, version, files }) => {
        const file = path.join(ctx.dir, 'packed.tgz');
        await pack(ctx.dir, { name, version }, file, files);
        return readFile(file);
      },
    };
  });
});
