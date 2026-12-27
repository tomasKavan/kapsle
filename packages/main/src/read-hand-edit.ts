import { isDeepStrictEqual } from 'node:util';
import type { PluginRegistry, Logger } from '@kapsle/module-sdk';

import { adoptDynamicFile } from './adopt-dynamic-file.js';
import { checkSkeleton } from './check-skeleton.js';
import type { LastRead } from './daemon-reload.js';
import type { PruneRevisionsInput } from './prune-revisions.js';
import { readDynamic } from './read-config.js';
import { dynamicPath, secretsPath } from './state-files.js';

/** What an apply reads the dynamic file again with. */
export interface ReadHandEditInput extends PruneRevisionsInput {
  /** The files as `main` last read or wrote them. */
  readonly last: LastRead;
  /** Tells which members are `sensitive`. */
  readonly registry: PluginRegistry;
  readonly log: Logger;
}

/** `read` is the files with the edit taken in. */
export type HandEdit =
  { readonly found: false } | { readonly found: true; readonly read: LastRead };

/**
 * Reads the dynamic file again and takes in an edit that no reload has read: its own revision and
 * copy, plain `sensitive` values moved to the secrets file (03 §5.1). Nothing is reloaded.
 */
export async function readHandEdit(input: ReadHandEditInput): Promise<HandEdit> {
  const { stateDir, keepRevisions, last, registry, log } = input;
  const { staticContent } = last;
  const file = await readDynamic(dynamicPath(stateDir));
  if (file.state === 'unparsable') {
    // one that did not parse before is no new edit
    if (last.unparsable !== undefined) return { found: false };
    const read = { staticContent, dynamic: last.dynamic, revision: 0, unparsable: file.issue };
    return { found: true, read };
  }
  if (last.unparsable === undefined && isDeepStrictEqual(file.content, last.dynamic)) {
    return { found: false };
  }

  const adopted = await adoptDynamicFile({
    stateDir,
    keepRevisions,
    registry,
    content: file.content,
    deletable: true,
  });
  if (!adopted.ok) {
    log.error('the hand edit is not stored: the secrets file cannot be read', undefined, {
      path: secretsPath(stateDir),
    });
  }
  const dynamic = adopted.ok ? adopted.content : file.content;
  const { revision } = checkSkeleton(dynamic, 'dynamic');
  return { found: true, read: { staticContent, dynamic, revision } };
}
