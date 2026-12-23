import { existsSync } from 'node:fs';
import { mkdir, realpath, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, expect, onTestFinished } from 'vitest';

import { createE2eContext, type E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';

const config = makeConfig({
  id: 'harness-dirs',
  title: 'the directories of a test context',
  description: 'Each test gets its own temp directories, removed afterwards',
});

/** A context that is disposed when the test ends, also when it fails. */
async function makeContext(): Promise<E2eContext> {
  const ctx = await createE2eContext();
  onTestFinished(() => ctx.dispose());
  return ctx;
}

const dirsOf = (ctx: E2eContext): string[] => [
  ctx.dir,
  ctx.env.KAPSLE_HOME,
  ctx.env.KAPSLE_RUNTIME_DIR,
];

const isInside = (child: string, parent: string): boolean =>
  child === parent || child.startsWith(parent + path.sep);

/** `/tmp` counts too: the OS temp directory can be too long for a socket path. */
async function isTemporary(dir: string): Promise<boolean> {
  const real = await realpath(dir);
  const roots = await Promise.all([tmpdir(), '/tmp'].map((root) => realpath(root)));
  return roots.some((root) => real !== root && isInside(real, root));
}

e2e(config, (test) => {
  test('[basics/01 §3.2] KAPSLE_HOME and KAPSLE_RUNTIME_DIR are existing temp dirs', async () => {
    const ctx = await makeContext();

    for (const dir of dirsOf(ctx)) {
      expect((await stat(dir)).isDirectory(), dir).toBe(true);
      expect(await isTemporary(dir), dir).toBe(true);
    }
    // A daemon does not start with a runtime directory that is open to others.
    expect((await stat(ctx.env.KAPSLE_RUNTIME_DIR)).mode & 0o077).toBe(0);
  });

  test('[basics/03 §1.4] two contexts alive at once share no directory', async () => {
    const first = await makeContext();
    const second = await makeContext();

    for (const a of dirsOf(first)) {
      for (const b of dirsOf(second)) {
        expect(isInside(a, b) || isInside(b, a), `${a} and ${b}`).toBe(false);
      }
    }
  });

  test('[basics/01 §3.2] a link socket path stays under about 100 bytes', async () => {
    const ctx = await makeContext();
    // A generously long driver id.
    const socket = path.join(ctx.env.KAPSLE_RUNTIME_DIR, 'links', `${'d'.repeat(32)}.sock`);

    expect(path.isAbsolute(socket)).toBe(true);
    expect(Buffer.byteLength(socket)).toBeLessThanOrEqual(100);
  });

  test('[basics/03 §2.1] dispose removes the directories and the files in them', async () => {
    const ctx = await makeContext();
    const dirs = dirsOf(ctx);
    for (const dir of dirs) {
      await mkdir(path.join(dir, 'nested'), { recursive: true });
      await writeFile(path.join(dir, 'nested', 'file'), 'x');
    }

    await ctx.dispose();

    expect(dirs.filter((dir) => existsSync(dir))).toEqual([]);
  });
});

e2e(config, (test) => {
  const dirs: string[] = [];

  test.fails(
    '[basics/03 §2.1] the factory disposes the context after a failing test',
    async ({ ctx }) => {
      dirs.push(...dirsOf(ctx));
      await writeFile(path.join(ctx.dir, 'file'), 'x');
      throw new Error('this test fails on purpose');
    },
  );

  // The check for the test above: it runs after that test's context is torn down.
  afterAll(() => {
    expect(dirs).toHaveLength(3);
    expect(dirs.filter((dir) => existsSync(dir))).toEqual([]);
  });
});
