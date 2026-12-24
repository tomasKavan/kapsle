import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Issue } from '@kapsle/module-sdk';

import type { MergedConfig } from '../merge-config.js';
import { readConfig, type ConfigContents, type ConfigFiles } from '../read-config.js';

/** A file of `tests/fixtures/config/` (02 §10.4). */
export const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../tests/fixtures/config/${name}`, import.meta.url));

/** The pair `<name>.static.yaml` and `<name>.dynamic.yaml`. */
export const fixturePair = (name: string): ConfigFiles => ({
  staticFile: fixture(`${name}.static.yaml`),
  dynamicFile: fixture(`${name}.dynamic.yaml`),
});

export async function contentsOf(files: ConfigFiles): Promise<ConfigContents> {
  const read = await readConfig(files);
  if (!read.ok) throw new Error(`not read: ${JSON.stringify(read.issues)}`);
  return read.contents;
}

export type Merged = Extract<MergedConfig, { ok: true }>;

export function accepted(merged: MergedConfig): Merged {
  if (!merged.ok) throw new Error(`rejected: ${JSON.stringify(merged.issues)}`);
  return merged;
}

/** What an issue is about, without its wording; in a stable order. */
export const causes = (issues: readonly Issue[]): Pick<Issue, 'path' | 'code' | 'rule'>[] =>
  issues
    .map(({ path, code, rule }) => ({ path, code, ...(rule === undefined ? {} : { rule }) }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

export interface ConfigDir {
  readonly files: ConfigFiles;
  writeStatic(text: string): Promise<void>;
  writeDynamic(text: string): Promise<void>;
  remove(): Promise<void>;
}

/** A temp directory for the files a case writes. */
export async function createConfigDir(): Promise<ConfigDir> {
  const dir = await mkdtemp(join(tmpdir(), 'kapsle-config-'));
  const files: ConfigFiles = {
    staticFile: join(dir, 'config.yaml'),
    dynamicFile: join(dir, 'config.dynamic.yaml'),
  };
  return {
    files,
    writeStatic: (text: string) => writeFile(files.staticFile, text),
    writeDynamic: (text: string) => writeFile(files.dynamicFile, text),
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}
