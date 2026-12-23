import type { Issue } from '@kapsle/module-sdk';

import type { ApiEntry, DriverEntry } from './instance-entry.js';
import type { MainConfig } from './main-config.js';
import type { ConfigContents } from './read-config.js';

/** Where a merged entry comes from; `builtin` is one that no file has (02 §5). */
export type EntrySource = 'static' | 'dynamic' | 'builtin';

/** The one config the rest of `main` works with (02 §4). */
export type MergedConfig =
  | {
      readonly ok: true;
      readonly main: MainConfig;
      /** The dynamic file's; 0 without one. */
      readonly revision: number;
      /** Always holds `kv` (02 §5). */
      readonly drivers: Readonly<Record<string, DriverEntry & { readonly source: EntrySource }>>;
      readonly apis: Readonly<Record<string, ApiEntry & { readonly source: EntrySource }>>;
      /** Of the dynamic file only: what is left out, and why (02 §7). */
      readonly issues: readonly Issue[];
    }
  /** The static file has an issue: fatal. `issues` holds those of both files. */
  | { readonly ok: false; readonly issues: readonly Issue[] };

/**
 * Checks the skeleton of both files and merges them by id, `drivers:` and `apis:` each, adding
 * the default `kv` entry (02 §4, §5).
 *
 * An id in both files leaves the dynamic entry out: `rule` `id-collision`, path `[section, id]`.
 */
export function mergeConfig(contents: ConfigContents): MergedConfig {
  throw new Error('NotImplemented', { cause: { contents } });
}
