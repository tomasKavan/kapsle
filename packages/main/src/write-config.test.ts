import { chmod, link, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { Value } from '@kapsle/module-sdk';
import { replaceFile } from '@kapsle/plugin-stage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Mapping } from './mapping.js';
import { readSecrets } from './read-secrets.js';
import type { Secrets } from './secrets.js';
import { stateFiles, type StateFiles } from './testing/revision-fixtures.js';
import { HIDDEN, ref, secretRegistry } from './testing/secret-fixtures.js';
import { writeConfig, type WriteConfigInput } from './write-config.js';

let stateDir: string;
let files: StateFiles;

beforeEach(async () => {
  stateDir = await mkdtemp(join(tmpdir(), 'kapsle-write-'));
  files = stateFiles(stateDir);
});
afterEach(async () => {
  await rm(stateDir, { recursive: true, force: true });
});

const acme = (keys: Readonly<Record<string, Value>> = {}): Mapping => ({ type: 'acme', ...keys });
const contentOf = (revision: number, drivers: Mapping): Mapping => ({ revision, drivers });

const owned = (value: string) => ({ owner: 'drivers.A', value }) as const;

const input = (content: Mapping, secrets: Secrets = {}, keepRevisions = 20): WriteConfigInput => ({
  stateDir,
  keepRevisions,
  content,
  secrets,
  registry: secretRegistry(),
});

async function write(...args: Parameters<typeof input>): Promise<void> {
  expect(await writeConfig(input(...args))).toEqual({ ok: true });
}

/** Revision 42 with the secret `r1`, as an earlier write left it. */
async function revision42(): Promise<void> {
  const content = contentOf(42, { A: acme({ password: ref('r1') }) });
  await files.writeSecrets({ r1: owned('old-pa55') });
  await files.writeDynamic(content);
  await files.writeRevision(42, content);
}

const NEXT = contentOf(43, { A: acme({ password: ref('r2') }) });
const NEW_SECRETS: Secrets = { r2: owned('n3w-pa55') };

/** Every ref of the dynamic file has its secret; reading each file proves that it parses. */
async function expectConsistent(): Promise<void> {
  const secrets = await files.readSecrets();
  const dynamic = JSON.stringify(await files.readDynamic());
  const refs = [...dynamic.matchAll(/"\$secret":"([^"]+)"/g)].map((match) => match[1]);
  expect(refs.length).toBeGreaterThan(0);
  for (const name of refs) expect(Object.keys(secrets)).toContain(name);
  for (const name of await files.revisionNames()) {
    await files.readRevision(Number.parseInt(name, 10));
  }
}

describe('writeConfig: order and files', () => {
  it('[03 §5.2] writes the new secrets, the dynamic file, the revision copy, then prunes', async () => {
    await revision42();
    const written: { file: string; revisions: string[] }[] = [];

    await writeConfig(input(NEXT, NEW_SECRETS, 1), {
      replaceFile: async (path, text, mode) => {
        written.push({ file: basename(path), revisions: await files.revisionNames() });
        await replaceFile(path, text, mode);
      },
    });

    // the fourth is the secrets file again, without `r1`: nothing refers to it any more
    expect(written.map(({ file }) => file)).toEqual([
      'config.secrets.yaml',
      'config.dynamic.yaml',
      '000043.yaml',
      'config.secrets.yaml',
    ]);
    expect(written[2]?.revisions).toEqual(['000042.yaml']);
    expect(await files.revisionNames()).toEqual(['000043.yaml']);
    expect(await files.readSecrets()).toEqual(NEW_SECRETS);
  });

  it.each([
    ['before the secrets', 0, 42, ['r1'], ['000042.yaml']],
    ['after the secrets', 1, 42, ['r1', 'r2'], ['000042.yaml']],
    ['after the dynamic file', 2, 43, ['r1', 'r2'], ['000042.yaml']],
    ['before the unused secret is dropped', 3, 43, ['r1', 'r2'], ['000043.yaml']],
  ])(
    '[03 §8] stopped %s: the files on disk read back consistent',
    async (_when, done, revision, names, revisions) => {
      await revision42();
      let writes = 0;

      const stopped = writeConfig(input(NEXT, NEW_SECRETS, 1), {
        replaceFile: async (path, text, mode) => {
          if (writes === done) throw new Error('stopped here');
          writes += 1;
          await replaceFile(path, text, mode);
        },
      });

      await expect(stopped).rejects.toThrow('stopped here');
      await expectConsistent();
      expect(await files.readDynamic()).toMatchObject({ revision });
      expect(Object.keys(await files.readSecrets()).sort()).toEqual(names);
      expect(await files.revisionNames()).toEqual(revisions);
    },
  );

  it('[03 §5.2] no file is written in place', async () => {
    await revision42();
    await files.writeRevision(43, contentOf(43, {}));
    const paths = [files.secrets, files.dynamic, files.revision(43)];
    const before = await Promise.all(paths.map((path) => readFile(path, 'utf8')));
    // a second name of each old file: a write in place would show through it
    for (const [index, path] of paths.entries()) {
      await link(path, join(stateDir, `old-${String(index)}`));
    }

    await write(NEXT, NEW_SECRETS);

    for (const [index, path] of paths.entries()) {
      expect(await readFile(path, 'utf8')).not.toBe(before[index]);
      expect(await readFile(join(stateDir, `old-${String(index)}`), 'utf8')).toBe(before[index]);
    }
  });

  it('[03 §5.1] the secrets file has mode 0600, also after it is written again', async () => {
    const mode = async () => (await stat(files.secrets)).mode & 0o777;
    await write(contentOf(1, { A: acme({ password: ref('r1') }) }), { r1: owned('one') });
    expect(await mode()).toBe(0o600);
    await chmod(files.secrets, 0o644);

    await write(NEXT, NEW_SECRETS);

    expect(await mode()).toBe(0o600);
  });

  it('[03 §4] a new secret is stored as { owner, value }, beside those already there', async () => {
    await revision42();

    await write(NEXT, NEW_SECRETS);

    expect(await files.readSecrets()).toEqual({ r1: owned('old-pa55'), r2: owned('n3w-pa55') });
  });

  it('[03 §5.1] the revision copy is config/revisions/<6 digits>.yaml', async () => {
    await write(NEXT, NEW_SECRETS);

    expect(await files.revisionNames()).toEqual(['000043.yaml']);
    expect(await files.readRevision(43)).toMatchObject(NEXT);
    expect(await files.readDynamic()).toEqual(NEXT);
  });

  it('[03 §5.1] the dynamic file starts with a comment: written by kapsle, edit in the inspector', async () => {
    await write(NEXT, NEW_SECRETS);

    const [first] = (await readFile(files.dynamic, 'utf8')).split('\n\n');
    expect(first).toMatch(/^#/);
    expect(first).toMatch(/kapsle/i);
    expect(first).toMatch(/inspector/i);
  });

  it('[03 §5.1] entries are stored as set, no defaults filled in', async () => {
    const content = contentOf(1, { A: acme() });

    await write(content);

    expect(await files.readDynamic()).toEqual(content);
    expect(await files.readRevision(1)).toMatchObject({ drivers: { A: { type: 'acme' } } });
    expect(await readFile(files.revision(1), 'utf8')).not.toContain('502');
  });

  it('[03 §4] a revision copy holds refs and `hidden`, never a secret or a hidden value', async () => {
    const content = contentOf(43, {
      A: acme({ password: ref('r2'), typo: 'unknown-field-value' }),
      B: { type: 'acme.gone', host: 'hand-host', password: 'hand-pa55' },
    });

    await write(content, NEW_SECRETS);

    // the file keeps what it has
    expect(await files.readDynamic()).toEqual(content);
    expect(await files.readRevision(43)).toMatchObject({
      drivers: {
        A: { type: 'acme', password: ref('r2'), typo: HIDDEN },
        B: { type: 'acme.gone', host: HIDDEN, password: HIDDEN },
      },
    });
    const copy = await readFile(files.revision(43), 'utf8');
    for (const value of ['n3w-pa55', 'unknown-field-value', 'hand-host', 'hand-pa55']) {
      expect(copy).not.toContain(value);
    }
  });

  it('[03 §4] an entry equal to the one in the newest copy is copied as it is', async () => {
    // written while the plugin was there, so nothing of it is a secret
    const removed = { type: 'acme.gone', host: 'nas', password: ref('r1') };
    await files.writeSecrets({ r1: owned('old-pa55') });
    await files.writeRevision(42, contentOf(42, { A: removed }));

    await write(contentOf(43, { A: removed, B: acme() }));

    expect(await files.readRevision(43)).toMatchObject({ drivers: { A: removed } });
  });
});

describe('writeConfig: a secrets file that does not parse', () => {
  const BROKEN = 'r1: { owner: drivers.A, value: broken-pa55\n';

  it('[03 §4] reads as unreadable, with nothing of its text', async () => {
    await writeFile(files.secrets, BROKEN);

    expect(await readSecrets(files.secrets)).toEqual({ ok: false, kind: 'unreadable' });
  });

  it('[03 §4] with secrets to add, nothing is written', async () => {
    await writeFile(files.secrets, BROKEN);
    await files.writeDynamic(contentOf(42, {}));
    const dynamic = await readFile(files.dynamic, 'utf8');

    const result = await writeConfig(input(NEXT, NEW_SECRETS));

    expect(result).toEqual({ ok: false, kind: 'secrets-unreadable' });
    expect(await readFile(files.secrets, 'utf8')).toBe(BROKEN);
    expect(await readFile(files.dynamic, 'utf8')).toBe(dynamic);
    expect(await files.revisionNames()).toEqual([]);
  });

  it('[03 §4] with none to add, the other files are written and it stays as it is', async () => {
    await writeFile(files.secrets, BROKEN);

    await write(contentOf(43, { A: acme() }), {}, 1);

    expect(await readFile(files.secrets, 'utf8')).toBe(BROKEN);
    expect(await files.revisionNames()).toEqual(['000043.yaml']);
  });
});
