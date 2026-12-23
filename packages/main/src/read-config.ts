import type { Issue, Value } from '@kapsle/module-sdk';

/** The paths of the two config files (02 §4). */
export interface ConfigFiles {
  readonly staticFile: string;
  readonly dynamicFile: string;
}

/** What the dynamic file gave. */
export type DynamicContent =
  /** `main.dynamicConfig` is not `true`: the file is not read. */
  | { readonly state: 'off' }
  | { readonly state: 'read'; readonly content: Value }
  /** Path `['dynamic']`, code `type`. */
  | { readonly state: 'unparsable'; readonly issue: Issue };

/** The parsed YAML of the config files, not checked yet. */
export interface ConfigContents {
  readonly staticContent: Value;
  readonly dynamic: DynamicContent;
}

/** `ok: false` when the static file cannot be read or parsed: path `['static']`, code `type`. */
export type ReadConfig =
  | { readonly ok: true; readonly contents: ConfigContents }
  | { readonly ok: false; readonly issues: readonly Issue[] };

/**
 * Reads the static file and, with `main.dynamicConfig`, the dynamic one (02 §7 step 2).
 *
 * A missing dynamic file and an empty file read as `{}`.
 */
export function readConfig(files: ConfigFiles): Promise<ReadConfig> {
  throw new Error('NotImplemented', { cause: { files } });
}
