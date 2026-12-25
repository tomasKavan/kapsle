import type { Issue } from '@kapsle/client';

/** A `ref` in a value that names no object (09 §3.13). */
export interface RefFailure {
  /** Member names and array indexes down to the ref, as in `Issue`. */
  readonly path: Issue['path'];
  readonly detail: string;
}
