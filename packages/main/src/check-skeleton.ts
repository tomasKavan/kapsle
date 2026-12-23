import type { Issue, Value } from '@kapsle/module-sdk';

import type { ApiEntry, DriverEntry } from './instance-entry.js';
import type { MainConfig } from './main-config.js';

/** Which of the two files a content comes from (02 §4). */
export type ConfigSource = 'static' | 'dynamic';

/** One file after the skeleton check. */
export interface Skeleton {
  /** The defaults for the dynamic file, whose `main:` is an issue. Not usable if `main` has one. */
  readonly main: MainConfig;
  /** The dynamic file's; 0 when it has none, and for the static file. */
  readonly revision: number;
  /** Only the entries without an issue. */
  readonly drivers: Readonly<Record<string, DriverEntry>>;
  readonly apis: Readonly<Record<string, ApiEntry>>;
  /** Every issue of the file. */
  readonly issues: readonly Issue[];
}

/**
 * Checks what is `main`'s in one file: the top level, `main:` and the head of every entry
 * (02 §7 step 3), and the two `kv-store` rules (02 §5, §7 step 4).
 *
 * Paths start at `['drivers' | 'apis', id]` or `['main', …]`; `[source]` when the file is no
 * mapping. Codes are those of 06 §5, and:
 * - `rule` `reserved-id`: id `main` or `bootstrap`, path `[section, id]`; also `kv` in the
 *   dynamic file
 * - `rule` `reserved-type`: the same two as `type`, path `[section, id, 'type']`
 * - `rule` `packages-need-lock`: path `['main', 'plugins', 'packages']` (04 §9.5)
 * - `enum`: `kv` of a type other than `kv-store`, path `['drivers', 'kv', 'type']`
 * - `required`: `kv-store` under another id without `path`, path `['drivers', id, 'path']`
 */
export function checkSkeleton(content: Value, source: ConfigSource): Skeleton {
  throw new Error('NotImplemented', { cause: { content, source } });
}
