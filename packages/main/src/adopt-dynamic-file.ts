import { isDeepStrictEqual } from 'node:util';
import type { PluginRegistry, Value } from '@kapsle/module-sdk';

import { checkSkeleton } from './check-skeleton.js';
import { deepFreeze } from './deep-freeze.js';
import { isMapping, type Mapping } from './mapping.js';
import { pruneRevisions, type PruneRevisionsInput } from './prune-revisions.js';
import { revisionView } from './revision-view.js';
import type { Secret, Secrets } from './secrets.js';
import { HIDDEN } from './show-entry.js';
import { dynamicPath, listRevisions, readStored, revisionPath } from './state-files.js';
import { storeSecrets } from './store-secrets.js';
import { writeConfig, writeRevisionCopy } from './write-config.js';

/** The dynamic file as a start or a reload read it. */
export interface AdoptDynamicFileInput extends PruneRevisionsInput {
  readonly content: Value;
  readonly registry: PluginRegistry;
}

/** `content` is what the file holds now. `secrets-unreadable` is that of `writeConfig`. */
export type AdoptDynamicFile =
  | { readonly ok: true; readonly content: Value }
  | { readonly ok: false; readonly kind: 'secrets-unreadable' };

/**
 * Compares the dynamic file with the newest revision copy (03 §5.1). A hand edit gets a new
 * revision above that copy and is written back, its plain `sensitive` values moved to the secrets
 * file. A missing copy of the current revision is written, with no new revision (03 §5.2).
 *
 * Nothing is written when there is no dynamic file, or its content is no mapping.
 */
export async function adoptDynamicFile(input: AdoptDynamicFileInput): Promise<AdoptDynamicFile> {
  const { stateDir, content, registry } = input;
  const unchanged: AdoptDynamicFile = { ok: true, content };
  if (!isMapping(content)) return unchanged;
  if ((await readStored(dynamicPath(stateDir))).state === 'missing') return unchanged;

  // 0 for a `revision` the file check rejects, so it never names a copy
  const { revision } = checkSkeleton(content, 'dynamic');
  const newest = (await listRevisions(stateDir)).at(-1);
  const moved = await moveSecrets(content, registry);

  if (newest === undefined || newest < revision) {
    const empty = [content['drivers'], content['apis']].every(
      (entries) => !isMapping(entries) || Object.keys(entries).length === 0,
    );
    if (revision === 0 && empty) return unchanged;
    // a plain secret is a hand edit: `main` never writes one
    if (revision > 0 && Object.keys(moved.secrets).length === 0) {
      await writeRevisionCopy({ stateDir, content, registry });
      await pruneRevisions(input);
      return unchanged;
    }
  } else {
    const copy = await readStored(revisionPath(stateDir, newest));
    if (copy.state === 'read') {
      // a plain value typed into a `sensitive` member differs from anything a copy holds
      const view = await revisionView(content, copy.content, registry, (value) =>
        typeof value === 'string' ? value : HIDDEN,
      );
      if (isDeepStrictEqual(view, copy.content)) return unchanged;
    }
  }

  const next: Mapping = deepFreeze({
    ...moved.content,
    revision: Math.max(newest ?? 0, revision) + 1,
  });
  const written = await writeConfig({ ...input, content: next, secrets: moved.secrets });
  return written.ok ? { ok: true, content: next } : written;
}

/** `content` with every plain `sensitive` value of its entries under a new ref (03 §4). */
async function moveSecrets(
  content: Mapping,
  registry: PluginRegistry,
): Promise<{ readonly content: Mapping; readonly secrets: Secrets }> {
  const secrets: Record<string, Secret> = {};
  const moved: Record<string, Value> = { ...content };
  for (const section of ['drivers', 'apis'] as const) {
    const entries = content[section];
    if (!isMapping(entries)) continue;
    const stored: [string, Value][] = [];
    for (const [id, entry] of Object.entries(entries)) {
      if (!isMapping(entry)) {
        stored.push([id, entry]);
        continue;
      }
      const one = await storeSecrets({ key: `${section}.${id}`, entry, registry });
      Object.assign(secrets, one.secrets);
      stored.push([id, one.entry]);
    }
    moved[section] = Object.fromEntries(stored);
  }
  return { content: moved, secrets };
}
