import { rm } from 'node:fs/promises';
import type { Value } from '@kapsle/module-sdk';
import { replaceFile } from '@kapsle/plugin-stage';
import { stringify } from 'yaml';

import { isMapping } from './mapping.js';
import { readSecrets } from './read-secrets.js';
import { isSecretRef } from './secret-ref.js';
import {
  dynamicPath,
  listRevisions,
  readStored,
  revisionPath,
  secretsPath,
} from './state-files.js';

/** What pruning works on. */
export interface PruneRevisionsInput {
  /** Holds the dynamic file, the secrets file and `config/revisions/` (03 §5.1). */
  readonly stateDir: string;
  /** `main.keepRevisions`. */
  readonly keepRevisions: number;
}

/** What writing the config files needs from outside; the default is the real one. */
export interface ConfigWriteDeps {
  readonly replaceFile?: typeof replaceFile;
}

/** The secrets file is for its owner alone (03 §5.1). */
export const SECRETS_MODE = 0o600;

/**
 * Step 4 of 03 §5.2: drops the oldest revisions beyond `keepRevisions`, then the secrets that
 * neither the dynamic file nor a kept revision refers to. A secrets file that does not parse stays
 * as it is, and so does one while a file that may refer to it does not parse.
 */
export async function pruneRevisions(
  { stateDir, keepRevisions }: PruneRevisionsInput,
  deps: ConfigWriteDeps = {},
): Promise<void> {
  const revisions = await listRevisions(stateDir);
  const dropped = Math.max(0, revisions.length - keepRevisions);
  for (const revision of revisions.slice(0, dropped)) await rm(revisionPath(stateDir, revision));

  const path = secretsPath(stateDir);
  const read = await readSecrets(path);
  if (!read.ok) return;
  const used = new Set<string>();
  const referring = [
    dynamicPath(stateDir),
    ...revisions.slice(dropped).map((revision) => revisionPath(stateDir, revision)),
  ];
  for (const file of referring) {
    const stored = await readStored(file);
    if (stored.state === 'unparsable') return;
    if (stored.state === 'read') collectRefs(stored.content, used);
  }
  const all = Object.entries(read.secrets);
  const kept = all.filter(([ref]) => used.has(ref));
  if (kept.length === all.length) return;
  const write = deps.replaceFile ?? replaceFile;
  await write(path, stringify(Object.fromEntries(kept)), SECRETS_MODE);
}

function collectRefs(value: Value, into: Set<string>): void {
  if (isSecretRef(value)) {
    into.add(value.$secret);
  } else if (Array.isArray(value) || isMapping(value)) {
    for (const member of Object.values<Value>(value)) collectRefs(member, into);
  }
}
