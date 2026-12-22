import type { ValueSchema } from '@kapsle/client';

import { NotImplemented } from '../not-implemented.js';
import type { PluginDescription, PluginRegistry } from '../plugin-registry.js';

/** What `describe` and `locate` of the fake answer from. */
export interface FakePluginInfo {
  readonly forms: Readonly<Record<string, ValueSchema>>;
  readonly package: string;
  readonly version: string;
  readonly root: string;
}

/** A `PluginRegistry` of the objects added to it (04 §11). */
export class FakePluginRegistry implements PluginRegistry {
  /** Each real load as `[kind, id]`, in order; a failed one too. */
  get loads(): readonly (readonly [kind: string, id: string])[] {
    throw new NotImplemented();
  }

  /**
   * Adds a plugin that resolves.
   *
   * @param plugin the object the factory returns
   */
  add(kind: string, id: string, plugin: object, info?: FakePluginInfo): this {
    throw new NotImplemented(kind, id, plugin, info);
  }

  /** Adds a plugin whose `resolve` rejects with `error`. */
  addFailing(kind: string, id: string, error: Error): this {
    throw new NotImplemented(kind, id, error);
  }

  has(kind: string, id: string): boolean {
    throw new NotImplemented(kind, id);
  }

  list(kind: string): readonly string[] {
    throw new NotImplemented(kind);
  }

  resolve<T>(kind: string, id: string): Promise<T> {
    throw new NotImplemented(kind, id);
  }

  describe(kind: string, id: string): Promise<PluginDescription> {
    throw new NotImplemented(kind, id);
  }

  locate(kind: string, id: string): { package: string; version: string; root: string } {
    throw new NotImplemented(kind, id);
  }
}
