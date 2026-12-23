import type { KapsleBlock } from './kapsle-block.js';

/** A package with a `kapsle` key, or a `package.json` too broken to tell (04 §6.1). */
export type FoundPackage<Source extends string> = {
  readonly name: string;
  /** Empty when the `package.json` does not give one. */
  readonly version: string;
  /** The package's directory. */
  readonly root: string;
  readonly source: Source;
} & (
  | { readonly ok: true; readonly block: KapsleBlock }
  /** Why it is malformed. */
  | { readonly ok: false; readonly detail: string }
);
