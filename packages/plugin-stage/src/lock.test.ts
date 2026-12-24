import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { tryLock } from './lock.js';

/** Calls `tryLock` in its own Node process, prints `held` or `busy`, and stays alive. */
const CHILD = `
  import { registerHooks } from 'node:module';
  // Node runs the TypeScript source, but does not map a '.js' specifier to its '.ts' file
  registerHooks({
    resolve(specifier, context, next) {
      try {
        return next(specifier, context);
      } catch (error) {
        if (!specifier.startsWith('.') || !specifier.endsWith('.js')) throw error;
        return next(specifier.slice(0, -3) + '.ts', context);
      }
    },
  });
  const [module, pluginsDir] = process.argv.slice(1);
  const { tryLock } = await import(module);
  const lock = tryLock(pluginsDir);
  process.stdout.write(lock ? 'held' : 'busy');
  setInterval(() => lock, 60_000);
`;

let pluginsDir: string;
let children: ChildProcess[];

beforeEach(async () => {
  pluginsDir = await mkdtemp(join(tmpdir(), 'kapsle-lock-'));
  children = [];
});
afterEach(async () => {
  await Promise.all(children.map(kill));
  await rm(pluginsDir, { recursive: true, force: true });
});

async function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = once(child, 'exit');
  child.kill('SIGKILL');
  await gone;
}

/** Starts the child and waits for what its `tryLock` answered. */
async function lockInChild(): Promise<{ child: ChildProcess; answer: string }> {
  const module = new URL('./lock.ts', import.meta.url).href;
  const child = spawn(process.execPath, [
    '--input-type=module',
    '--eval',
    CHILD,
    module,
    pluginsDir,
  ]);
  children.push(child);
  let errors = '';
  child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString()));
  const answer = await new Promise<string>((resolve, reject) => {
    child.stdout.once('data', (chunk: Buffer) => {
      resolve(chunk.toString());
    });
    child.once('close', () => {
      reject(new Error(`the child ended: ${errors}`));
    });
  });
  return { child, answer };
}

describe('[04 §9.3] the lock of a staging', () => {
  it('[04 §11] a second `tryLock` gets nothing, and succeeds after `release()`', () => {
    const first = tryLock(pluginsDir);
    expect(first).toBeDefined();

    expect(tryLock(pluginsDir)).toBeUndefined();

    first?.release();
    const second = tryLock(pluginsDir);
    expect(second).toBeDefined();
    second?.release();
  });

  it('[04 §11] `tryLock` in another process gets nothing while the lock is held', async () => {
    const lock = tryLock(pluginsDir);

    const { answer } = await lockInChild();

    expect(answer).toBe('busy');
    lock?.release();
  });

  it('[04 §11] the lock another process holds is free once that process is killed', async () => {
    const { child, answer } = await lockInChild();
    expect(answer).toBe('held');
    expect(tryLock(pluginsDir)).toBeUndefined();

    await kill(child);

    const lock = tryLock(pluginsDir);
    expect(lock).toBeDefined();
    lock?.release();
  });

  it('[04 §9.3] a `.lock` file that nobody holds does not block, and stays on disk', async () => {
    const file = join(pluginsDir, '.lock');
    await writeFile(file, '');

    const lock = tryLock(pluginsDir);
    expect(lock).toBeDefined();
    lock?.release();

    await expect(access(file)).resolves.toBeUndefined();
  });
});
