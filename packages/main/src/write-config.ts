import { mkdir, stat } from 'node:fs/promises';
import type { PluginRegistry, Value } from '@kapsle/module-sdk';
import { replaceFile } from '@kapsle/plugin-stage';
import { stringify } from 'yaml';

import type { Mapping } from './mapping.js';
import {
  pruneRevisions,
  SECRETS_MODE,
  type ConfigWriteDeps,
  type PruneRevisionsInput,
} from './prune-revisions.js';
import { readSecrets } from './read-secrets.js';
import { revisionView } from './revision-view.js';
import type { Secrets } from './secrets.js';
import { HIDDEN } from './show-entry.js';
import {
  dynamicPath,
  isMissing,
  listRevisions,
  readStored,
  revisionPath,
  revisionsDir,
  secretsPath,
} from './state-files.js';

const HEADER = '# Written by kapsle. Edit it through the inspector.\n\n';

/** One new state of the dynamic file. */
export interface WriteConfigInput extends PruneRevisionsInput {
  /** The whole file: `revision`, `drivers:` and `apis:`, refs in place of secrets. */
  readonly content: Mapping;
  /** The new ones only, added to those already stored. */
  readonly secrets: Secrets;
  /** Tells what the revision copy shows as `hidden` (03 §4). */
  readonly registry: PluginRegistry;
}

/** `secrets-unreadable`: there are secrets to add and the file does not parse; nothing is written. */
export type WriteConfig =
  { readonly ok: true } | { readonly ok: false; readonly kind: 'secrets-unreadable' };

/**
 * Writes the files in the order of 03 §5.2: the new secrets, the dynamic file, the revision copy,
 * then `pruneRevisions`.
 */
export async function writeConfig(
  input: WriteConfigInput,
  deps: ConfigWriteDeps = {},
): Promise<WriteConfig> {
  const { stateDir, content, secrets } = input;
  const write = deps.replaceFile ?? replaceFile;

  if (Object.keys(secrets).length > 0) {
    const path = secretsPath(stateDir);
    const stored = await readSecrets(path);
    if (!stored.ok) return { ok: false, kind: 'secrets-unreadable' };
    await write(path, stringify({ ...stored.secrets, ...secrets }), SECRETS_MODE);
  }

  await replaceDynamicFile(stateDir, content, deps);
  await writeRevisionCopy(input, deps);
  await pruneRevisions(input, deps);
  return { ok: true };
}

/** Step 2 of 03 §5.2. A mode the user has narrowed stays. */
export async function replaceDynamicFile(
  stateDir: string,
  content: Mapping,
  deps: ConfigWriteDeps = {},
): Promise<void> {
  const path = dynamicPath(stateDir);
  await (deps.replaceFile ?? replaceFile)(path, HEADER + yamlOf(content), await modeOf(path));
}

/** Rewrites a kept copy: its modification time, the `at` of `revisions`, stays (03 §4). */
export async function replaceCopy(
  stateDir: string,
  revision: number,
  content: Mapping,
): Promise<void> {
  const path = revisionPath(stateDir, revision);
  const { mode, mtime } = await stat(path);
  await replaceFile(path, yamlOf(content), mode & 0o777, mtime);
}

/** Step 3 of 03 §5.2: the copy of `content.revision`, with `hidden` values (03 §4). */
export async function writeRevisionCopy(
  { stateDir, content, registry }: Pick<WriteConfigInput, 'stateDir' | 'content' | 'registry'>,
  deps: ConfigWriteDeps = {},
): Promise<void> {
  const { revision } = content;
  if (typeof revision !== 'number') throw new Error('the content has no revision');
  const newest = (await listRevisions(stateDir)).at(-1);
  const before =
    newest === undefined ? undefined : await readStored(revisionPath(stateDir, newest));
  // a secret is a ref by now; whatever is not one is not shown
  const copy = await revisionView(
    content,
    before?.state === 'read' ? before.content : undefined,
    registry,
    () => HIDDEN,
  );
  await mkdir(revisionsDir(stateDir), { recursive: true });
  await (deps.replaceFile ?? replaceFile)(revisionPath(stateDir, revision), yamlOf(copy));
}

const yamlOf = (content: Value): string => stringify(content, { aliasDuplicateObjects: false });

/** `undefined` for a file that is not there. */
async function modeOf(path: string): Promise<number | undefined> {
  try {
    return (await stat(path)).mode & 0o777;
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}
