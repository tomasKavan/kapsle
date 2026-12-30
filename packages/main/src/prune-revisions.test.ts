import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Value } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { pruneRevisions } from './prune-revisions.js';
import { revisionName, stateFiles, type StateFiles } from './testing/revision-fixtures.js';
import { ref } from './testing/secret-fixtures.js';

let stateDir: string;
let files: StateFiles;

beforeEach(async () => {
  stateDir = await mkdtemp(join(tmpdir(), 'kapsle-prune-'));
  files = stateFiles(stateDir);
});
afterEach(async () => {
  await rm(stateDir, { recursive: true, force: true });
});

const prune = (keepRevisions: number): Promise<void> => pruneRevisions({ stateDir, keepRevisions });

const contentOf = (revision: number, entry: Value = { type: 'acme' }): Value => ({
  revision,
  drivers: { A: entry },
});
const using = (name: string): Value => ({ type: 'acme', password: ref(name) });

const secretsOf = (...names: string[]) =>
  Object.fromEntries(names.map((name) => [name, { owner: 'drivers.A', value: `v-${name}` }]));

const kept = async (): Promise<string[]> => Object.keys(await files.readSecrets()).sort();

describe('pruneRevisions', () => {
  it('[03 §8] revisions beyond keepRevisions are dropped, oldest first', async () => {
    for (const number of [8, 9, 10, 11]) await files.writeRevision(number, contentOf(number));
    await files.writeDynamic(contentOf(11));

    await prune(2);

    expect(await files.revisionNames()).toEqual([revisionName(10), revisionName(11)]);
  });

  it('[03 §8] no more revisions than keepRevisions: none is dropped', async () => {
    for (const number of [1, 2]) await files.writeRevision(number, contentOf(number));
    await files.writeDynamic(contentOf(2));

    await prune(2);

    expect(await files.revisionNames()).toEqual([revisionName(1), revisionName(2)]);
  });

  it('[03 §8] a secret survives while the dynamic file or a kept revision refers to it', async () => {
    await files.writeRevision(1, contentOf(1, using('dropped')));
    await files.writeRevision(2, contentOf(2, using('old')));
    await files.writeRevision(3, contentOf(3, using('newest')));
    await files.writeDynamic(contentOf(3, using('file')));
    await files.writeSecrets(secretsOf('dropped', 'old', 'newest', 'file'));

    await prune(2);

    expect(await files.readSecrets()).toEqual(secretsOf('old', 'newest', 'file'));
  });

  it('[03 §5.2] a secret that nothing refers to is dropped, the spare one of a stopped write too', async () => {
    await files.writeRevision(1, contentOf(1, using('used')));
    await files.writeDynamic(contentOf(1, using('used')));
    await files.writeSecrets(secretsOf('used', 'spare'));

    await prune(20);

    expect(await kept()).toEqual(['used']);
  });

  it('[03 §5.2] a ref in a nested plugin, an array item or an entry with no plugin keeps its secret', async () => {
    const content: Value = {
      revision: 1,
      drivers: {
        A: {
          type: 'acme',
          part: { use: 'login', config: { password: ref('nested') } },
          list: [{ password: ref('item') }],
        },
        B: { type: 'acme.gone', deep: { list: [ref('unknown')] } },
      },
      apis: { C: { type: 'acme', password: ref('api') } },
    };
    await files.writeDynamic(content);
    await files.writeSecrets(secretsOf('nested', 'item', 'unknown', 'api', 'spare'));

    await prune(20);

    expect(await kept()).toEqual(['api', 'item', 'nested', 'unknown']);
  });

  it('[03 §4] a secrets file that does not parse stays as it is', async () => {
    const broken = 'r1: { owner: drivers.A, value: broken-pa55\n';
    for (const number of [1, 2]) await files.writeRevision(number, contentOf(number));
    await files.writeDynamic(contentOf(2));
    await writeFile(files.secrets, broken);

    await prune(1);

    expect(await readFile(files.secrets, 'utf8')).toBe(broken);
    expect(await files.revisionNames()).toEqual([revisionName(2)]);
  });
});
