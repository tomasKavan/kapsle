import { isDeepStrictEqual } from 'node:util';
import type { PluginRegistry, Value } from '@kapsle/module-sdk';

import { checkSkeleton } from './check-skeleton.js';
import { deepFreeze } from './deep-freeze.js';
import { mapEntries } from './map-entries.js';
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
  /** Stands for the newest copy when a failed move left that one behind (03 §4). */
  readonly compare?: { readonly newest: Value | undefined };
  /** The file was there before: a missing one is a hand edit too, `content` then being `{}`. */
  readonly deletable?: boolean;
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
 * Nothing is written when there is no dynamic file, unless `deletable`, or its content is no
 * mapping.
 */
export async function adoptDynamicFile(input: AdoptDynamicFileInput): Promise<AdoptDynamicFile> {
  const { stateDir, content, registry } = input;
  const unchanged: AdoptDynamicFile = { ok: true, content };
  if (!isMapping(content)) return unchanged;
  const missing = (await readStored(dynamicPath(stateDir))).state === 'missing';
  if (missing && input.deletable !== true) return unchanged;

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
    const copy =
      input.compare?.newest === undefined
        ? await readStored(revisionPath(stateDir, newest))
        : ({ state: 'read', content: input.compare.newest } as const);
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
  const moved = await mapEntries(content, async (key, entry) => {
    const one = await storeSecrets({ key, entry, registry });
    Object.assign(secrets, one.secrets);
    return one.entry;
  });
  return { content: moved, secrets };
}
