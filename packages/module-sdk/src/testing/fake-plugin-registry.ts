import type { ValueSchema } from '@kapsle/client';

import type { PluginMeta } from '../plugin-meta.js';
import type { PluginDescription, PluginRegistry } from '../plugin-registry.js';

/** What `describe` and `locate` of the fake answer from. */
export interface FakePluginInfo {
  readonly forms: Readonly<Record<string, ValueSchema>>;
  readonly package: string;
  readonly version: string;
  readonly root: string;
}

interface Entry {
  readonly outcome: { readonly plugin: object } | { readonly error: Error };
  readonly info?: FakePluginInfo | undefined;
  loaded?: Promise<object>;
}

/** A `PluginRegistry` of the objects added to it (04 §11). */
export class FakePluginRegistry implements PluginRegistry {
  readonly #kinds = new Map<string, Map<string, Entry>>();
  readonly #loads: (readonly [kind: string, id: string])[] = [];

  /** Each real load as `[kind, id]`, in order; a failed one too. */
  get loads(): readonly (readonly [kind: string, id: string])[] {
    return this.#loads;
  }

  /**
   * Adds a plugin that resolves.
   *
   * @param plugin the object the factory returns
   */
  add(kind: string, id: string, plugin: object, info?: FakePluginInfo): this {
    return this.#set(kind, id, { outcome: { plugin }, info });
  }

  /** Adds a plugin whose `resolve` rejects with `error`. */
  addFailing(kind: string, id: string, error: Error): this {
    return this.#set(kind, id, { outcome: { error } });
  }

  has(kind: string, id: string): boolean {
    return this.#kinds.get(kind)?.has(id) ?? false;
  }

  list(kind: string): readonly string[] {
    return [...(this.#kinds.get(kind)?.keys() ?? [])];
  }

  // The overload types the result without a cast: the caller names T.
  resolve<T>(kind: string, id: string): Promise<T>;
  resolve(kind: string, id: string): Promise<unknown> {
    const entry = this.#kinds.get(kind)?.get(id);
    if (entry === undefined) return Promise.reject(new Error(`unknown plugin: ${kind} ${id}`));
    if (entry.loaded === undefined) {
      this.#loads.push([kind, id]);
      const { outcome } = entry;
      entry.loaded =
        'error' in outcome ? Promise.reject(outcome.error) : Promise.resolve(outcome.plugin);
    }
    return entry.loaded;
  }

  async describe(kind: string, id: string): Promise<PluginDescription> {
    const { meta } = await this.resolve<{ readonly meta: PluginMeta }>(kind, id);
    return { meta, forms: this.#info(kind, id).forms };
  }

  locate(kind: string, id: string): { package: string; version: string; root: string } {
    const { package: name, version, root } = this.#info(kind, id);
    return { package: name, version, root };
  }

  #set(kind: string, id: string, entry: Entry): this {
    const ids = this.#kinds.get(kind) ?? new Map<string, Entry>();
    this.#kinds.set(kind, ids.set(id, entry));
    return this;
  }

  #info(kind: string, id: string): FakePluginInfo {
    const info = this.#kinds.get(kind)?.get(id)?.info;
    if (info === undefined) throw new Error(`no info for plugin: ${kind} ${id}`);
    return info;
  }
}
