import type { ValueSchema } from '@kapsle/client';

import type { PluginMeta } from './plugin-meta.js';

/** What `describe` tells about one plugin. */
export interface PluginDescription {
  readonly meta: PluginMeta;
  /** The kind's forms, plus `config` for a driver, an api and a nestable kind. */
  readonly forms: Readonly<Record<string, ValueSchema>>;
}

/** The plugins of one process (04 §6.2). */
export interface PluginRegistry {
  /** Reads the manifest only; loads nothing. */
  has(kind: string, id: string): boolean;
  /** The ids of a kind, from the manifest only. */
  list(kind: string): readonly string[];
  /** Memoized per `(kind, id)`, a failure too. */
  resolve<T>(kind: string, id: string): Promise<T>;
  describe(kind: string, id: string): Promise<PluginDescription>;
  /** From the manifest only. `root` is the package's directory. */
  locate(kind: string, id: string): { package: string; version: string; root: string };
}
