// The revision copies `main` keeps (03 §5.1); the driver only reads them.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type { InstanceKey, Value } from '@kapsle/module-sdk';
import { parse } from 'yaml';
import { z } from 'zod';

import { SECTIONS } from './candidate.js';
import type { KeptFile } from './kept-file.js';
import type { RevisionInfo } from './revision-info.js';

// not `z.record`: it skips a `__proto__` key
const section = z.custom<Readonly<Record<string, Value>>>((data) =>
  z.core.util.isPlainObject(data),
);
const copy = z.object({ drivers: section.optional(), apis: section.optional() });

const directory = (stateDir: string): string => join(stateDir, 'config', 'revisions');

const copyPath = (stateDir: string, revision: number): string =>
  join(directory(stateDir), `${String(revision).padStart(6, '0')}.yaml`);

/** `undefined` for what is not there. */
async function unlessMissing<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/** The copy of `revision`; `undefined` once it is pruned, or while `unmoved` names it (03 §4). */
export async function readRevision(
  stateDir: string,
  revision: number,
  unmoved: readonly number[] = [],
): Promise<KeptFile | undefined> {
  if (unmoved.includes(revision)) return undefined;
  const text = await unlessMissing(readFile(copyPath(stateDir, revision), 'utf8'));
  if (text === undefined) return undefined;
  const { drivers = {}, apis = {} } = copy.parse(parse(text, { logLevel: 'error' }));
  return { revision, drivers, apis };
}

/** The entries added, changed or removed from `older` to `newer` (03 §2.4). */
function changedKeys(older: KeptFile | undefined, newer: KeptFile): InstanceKey[] {
  return SECTIONS.flatMap((name) => {
    const before = new Map(Object.entries(older?.[name] ?? {}));
    const after = new Map(Object.entries(newer[name]));
    return [...new Set([...before.keys(), ...after.keys()])]
      .filter((id) => !isDeepStrictEqual(before.get(id), after.get(id)))
      .map((id): InstanceKey => `${name}.${id}`);
  });
}

/** Every kept copy, newest first. */
export async function listRevisions(
  stateDir: string,
  unmoved: readonly number[] = [],
): Promise<readonly RevisionInfo[]> {
  const names = (await unlessMissing(readdir(directory(stateDir)))) ?? [];
  const numbers = names
    .filter((name) => /^\d{6,}\.yaml$/.test(name))
    .map((name) => Number.parseInt(name, 10))
    .sort((a, b) => a - b);

  const list: RevisionInfo[] = [];
  let older: KeptFile | undefined;
  for (const revision of numbers) {
    const file = await readRevision(stateDir, revision, unmoved);
    const stats = await unlessMissing(stat(copyPath(stateDir, revision)));
    // unmoved, or pruned since the listing
    if (file === undefined || stats === undefined) continue;
    // without an older copy nothing is known to have changed, but revision 1 made them all
    const changed = older === undefined && revision !== 1 ? [] : changedKeys(older, file);
    list.push({ revision, at: stats.mtime, changed });
    older = file;
  }
  return list.reverse();
}
