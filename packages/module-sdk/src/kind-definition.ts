import type { ValueSchema } from '@kapsle/client';

import type { PluginMeta } from './plugin-meta.js';
import type { PluginRegistry } from './plugin-registry.js';

/** What the owner of a kind says about it (04 §5.1). `T` is what its plugins resolve to. */
export interface KindDefinition<T, K extends object = object> {
  /** Equals the `kind` of the manifest's `defines` entry. */
  readonly kind: string;
  /** Of the kind itself, for grouping in the UI. */
  readonly meta: PluginMeta;
  /** `T` is `Configurable` and may sit in a module's config (04 §8). */
  readonly nestable?: true;
  /** Data outside config names the plugins, so removing their package leaves it dangling. */
  readonly keptOutside?: true;
  /**
   * Checks what the factory returned.
   *
   * @param id the manifest's id, which an id the export names itself must equal
   * @throws on a bad shape or another id
   */
  guard(mod: unknown, id: string): T;
  /** Left out: `p.meta`. */
  metaOf?(p: T): PluginMeta;
  /** The forms `describe` returns; `config` of a `Configurable` is added to them. */
  forms?(p: T): Readonly<Record<string, ValueSchema>>;
  /** The owner kit of this kind's plugins (04 §5.1a). Built once per process. */
  kit?(plugins: PluginRegistry): K;
}
