/** The files `main` keeps in its state directory (03 §5.1). */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Value } from '@kapsle/module-sdk';

import { parseYaml } from './read-config.js';

export const dynamicPath = (stateDir: string): string => join(stateDir, 'config.dynamic.yaml');

export const secretsPath = (stateDir: string): string => join(stateDir, 'config.secrets.yaml');

export const revisionsDir = (stateDir: string): string => join(stateDir, 'config', 'revisions');

export const revisionPath = (stateDir: string, revision: number): string =>
  join(revisionsDir(stateDir), `${String(revision).padStart(6, '0')}.yaml`);

/** `unparsable` says no more, as a parse error quotes the text (03 §4). */
export type StoredFile =
  | { readonly state: 'missing' }
  | { readonly state: 'unparsable' }
  | { readonly state: 'read'; readonly content: Value };

export async function readStored(path: string): Promise<StoredFile> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (isMissing(error)) return { state: 'missing' };
    throw error;
  }
  try {
    return { state: 'read', content: parseYaml(text) };
  } catch {
    return { state: 'unparsable' };
  }
}

/** The numbers of the revision copies, oldest first. */
export async function listRevisions(stateDir: string): Promise<readonly number[]> {
  let names: string[];
  try {
    names = await readdir(revisionsDir(stateDir));
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  return names
    .filter((name) => /^\d{6,}\.yaml$/.test(name))
    .map((name) => Number.parseInt(name, 10))
    .sort((a, b) => a - b);
}

export const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';
