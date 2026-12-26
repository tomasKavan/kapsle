import type { replaceFile } from './replace-file.js';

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

/**
 * Step 4 of 03 §5.2: drops the oldest revisions beyond `keepRevisions`, then the secrets that
 * neither the dynamic file nor a kept revision refers to. A secrets file that does not parse stays
 * as it is.
 */
export function pruneRevisions(
  input: PruneRevisionsInput,
  deps: ConfigWriteDeps = {},
): Promise<void> {
  return Promise.reject(
    new Error(`NotImplemented: pruneRevisions ${input.stateDir}, ${Object.keys(deps).join()}`),
  );
}
