import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import type { FoundPackage } from './found-package.js';
import { kapsleBlock } from './kapsle-block.js';

const identity = z.object({ name: z.string().min(1), version: z.string() });
const declaring = z.looseObject({ kapsle: z.unknown() });

/**
 * The packages of the roots, in the order of the roots, then of their directories
 * (04 §6.1 steps 1 and 2). Imports nothing.
 */
export async function readPackages<Source extends string>(
  roots: readonly { readonly source: Source; readonly path: string }[],
): Promise<readonly FoundPackage<Source>[]> {
  const found: FoundPackage<Source>[] = [];
  for (const { source, path } of roots) {
    for (const dir of await packageDirs(path)) {
      const root = join(path, dir);
      const text = await unlessCode(readFile(join(root, 'package.json'), 'utf8'), [
        'ENOENT',
        'ENOTDIR',
      ]);
      if (text !== undefined) {
        found.push(...parsePackage(text, dir, root, source));
      }
    }
  }
  return found;
}

/** The `name` and `@scope/name` directories of a `node_modules`, sorted. */
async function packageDirs(root: string): Promise<readonly string[]> {
  const dirs: string[] = [];
  for (const entry of await entriesOf(root, ['ENOENT'])) {
    if (entry.startsWith('@')) {
      // a stray file or a dangling link holds no packages
      const scoped = await entriesOf(join(root, entry), ['ENOENT', 'ENOTDIR']);
      dirs.push(...scoped.map((name) => `${entry}/${name}`));
    } else {
      dirs.push(entry);
    }
  }
  return dirs.sort();
}

async function entriesOf(dir: string, absent: readonly string[]): Promise<readonly string[]> {
  const entries = (await unlessCode(readdir(dir), absent)) ?? [];
  return entries.filter((entry) => !entry.startsWith('.'));
}

/** `undefined` when the file system answers with one of these codes. */
async function unlessCode<T>(read: Promise<T>, codes: readonly string[]): Promise<T | undefined> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof Error && 'code' in error && codes.some((code) => code === error.code)) {
      return undefined;
    }
    throw error;
  }
}

/** Empty for a package without a `kapsle` key. */
function parsePackage<Source extends string>(
  text: string,
  dir: string,
  root: string,
  source: Source,
): readonly FoundPackage<Source>[] {
  const unnamed = { name: dir, version: '', root, source, ok: false } as const;

  let json: unknown;
  try {
    // Node and npm accept a byte order mark
    json = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    return [{ ...unnamed, detail: `package.json is not valid JSON: ${String(error)}` }];
  }

  const manifest = declaring.safeParse(json);
  if (!manifest.success || !('kapsle' in manifest.data)) {
    return [];
  }

  const named = identity.safeParse(manifest.data);
  if (!named.success) {
    return [{ ...unnamed, detail: detailOf(named.error, []) }];
  }

  const { name, version } = named.data;
  const block = kapsleBlock.safeParse(manifest.data.kapsle);
  return [
    block.success
      ? { name, version, root, source, ok: true, block: block.data }
      : { name, version, root, source, ok: false, detail: detailOf(block.error, ['kapsle']) },
  ];
}

/** Each issue with the key it is at. */
function detailOf(error: z.ZodError, prefix: readonly string[]): string {
  return error.issues
    .map((issue) => `${[...prefix, ...issue.path.map(String)].join('.')}: ${issue.message}`)
    .join('; ');
}
