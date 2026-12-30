import { AsyncLocalStorage } from 'node:async_hooks';

import type { ValueSchema } from '@kapsle/client';

import type { Configurable } from './configurable.js';
import type { HostKits } from './host-kits.js';
import type { KindDefinition } from './kind-definition.js';
import { loadExport } from './load-export.js';
import type { Manifest, ManifestEntry } from './manifest.js';
import { memberOf } from './member-of.js';
import { ownerKitOf } from './owner-kit-of.js';
import type { PluginMeta } from './plugin-meta.js';
import { pluginKindsOf } from './plugin-kinds-of.js';
import type { PluginDescription, PluginRegistry } from './plugin-registry.js';
import type { Plugin } from './plugin.js';
import { Values } from './values.js';
import { WaitGraph } from './wait-graph.js';

interface LoadedKind {
  readonly definition: KindDefinition<unknown>;
  readonly ownerKit: object;
}

interface Slot {
  readonly name: string;
  readonly plugin: Promise<unknown>;
  pending: boolean;
  /** Set when the plugin is on a cycle: it fails even if its factory catches the rejection. */
  cycle?: Error;
}

/**
 * The registry of one process (04 §6.2). Imports nothing until a plugin is resolved.
 *
 * @param manifest the result of assembly
 * @param hostKits the kit namespaces of the `driver` and `api` kinds
 */
export function createPluginRegistry(manifest: Manifest, hostKits: HostKits): PluginRegistry {
  const kinds = new Map<string, Promise<LoadedKind>>();
  const slots = new Map<string, Map<string, Slot>>();
  const waits = new WaitGraph<Slot>();
  // The plugin being built in this async context. One `plugins` object then serves every factory,
  // and a call through an owner kit, which is shared by its kind, still names its caller.
  const building = new AsyncLocalStorage<Slot>();

  const entryOf = (kind: string, id: string): ManifestEntry => {
    const entry = manifest.plugins.get(kind)?.get(id);
    if (entry === undefined) throw new Error(`unknown plugin: ${kind} ${id}`);
    return entry;
  };

  const loadKind = (kind: string): Promise<LoadedKind> => {
    let loaded = kinds.get(kind);
    if (loaded === undefined) {
      loaded = (async () => {
        const entry = manifest.kinds.get(kind);
        if (entry === undefined) throw new Error(`unknown kind: ${kind}`);
        const definition = await loadExport(entry);
        if (!isKindDefinition(definition) || definition.kind !== kind) {
          throw new Error(`${entry.package}: not a KindDefinition of the kind \`${kind}\``);
        }
        if (definition.keptOutside !== entry.keptOutside) {
          throw new Error(
            `${entry.package}: \`keptOutside\` of the kind \`${kind}\` differs from its \`defines\` entry`,
          );
        }
        return { definition, ownerKit: ownerKitOf(kind, plugins, definition, hostKits) };
      })();
      kinds.set(kind, loaded);
    }
    return loaded;
  };

  // loads the referred kinds' definitions, never a plugin of one
  const checkRefs = async (name: string, schema: ValueSchema): Promise<void> => {
    for (const referred of pluginKindsOf(schema)) {
      const { definition } = await loadKind(referred);
      if (definition.nestable !== true) {
        throw new Error(`${name}: \`config\` refers to the kind \`${referred}\`, not nestable`);
      }
    }
  };

  const build = async (kind: string, id: string, entry: ManifestEntry): Promise<unknown> => {
    const { definition, ownerKit } = await loadKind(kind);
    const factory = await loadExport(entry);
    if (!isFactory(factory)) throw new Error(`${kind} ${id}: the export is not a factory`);
    const made = await factory({ ...ownerKit, Values, plugins });
    const plugin = definition.guard(made, id);
    if (memberOf(metaOf(definition, plugin), 'label') === undefined) {
      throw new Error(`${kind} ${id}: no \`meta.label\``);
    }
    const schema = configSchemaOf(definition, plugin);
    if (schema !== undefined) await checkRefs(`${kind} ${id}`, schema);
    return plugin;
  };

  const createSlot = (kind: string, id: string): Slot => {
    const entry = entryOf(kind, id);
    const ids = slots.get(kind) ?? new Map<string, Slot>();
    slots.set(kind, ids);

    // starts in a microtask, so the slot exists before anything of the build can ask for it
    const plugin: Promise<unknown> = Promise.resolve()
      .then(() => building.run(slot, () => build(kind, id, entry)))
      .finally(() => {
        slot.pending = false;
        waits.settle(slot);
        // replaces whatever the factory ended with
        if (slot.cycle !== undefined) throw slot.cycle;
      });
    const slot: Slot = { name: `${kind} ${id}`, plugin, pending: true };
    ids.set(id, slot);
    return slot;
  };

  const request = (kind: string, id: string): Promise<unknown> => {
    const slot = slots.get(kind)?.get(id) ?? createSlot(kind, id);
    const caller = building.getStore();
    // a plugin's own later calls run in its context too, but nothing waits on a built one
    if (caller?.pending !== true || !slot.pending) return slot.plugin;

    const cycle = waits.add(caller, slot);
    if (cycle.length === 0) return slot.plugin;
    const names = cycle.map((s) => s.name).join(', ');
    const error = new Error(`plugin factories wait on each other: ${names}`);
    for (const member of cycle) member.cycle ??= error;
    return Promise.reject(error);
  };

  // The overload types the result without a cast: the caller names T.
  function resolve<T>(kind: string, id: string): Promise<T>;
  async function resolve(kind: string, id: string): Promise<unknown> {
    return request(kind, id);
  }

  const describe = async (kind: string, id: string): Promise<PluginDescription> => {
    const plugin = await resolve<unknown>(kind, id);
    const { definition } = await loadKind(kind);
    const meta = metaOf(definition, plugin);
    if (!isPluginMeta(meta)) throw new Error(`${kind} ${id}: no \`meta.label\``);
    const forms: Record<string, ValueSchema> = { ...definition.forms?.(plugin) };
    const schema = configSchemaOf(definition, plugin);
    if (schema !== undefined) forms['config'] = schema;
    return { meta, forms };
  };

  const plugins: PluginRegistry = {
    has: (kind, id) => manifest.plugins.get(kind)?.has(id) ?? false,
    list: (kind) => [...(manifest.plugins.get(kind)?.keys() ?? [])],
    resolve,
    describe,
    locate: (kind, id) => {
      const { package: name, version, root } = entryOf(kind, id);
      return { package: name, version, root };
    },
  };
  return plugins;
}

function isKindDefinition(x: unknown): x is KindDefinition<unknown> {
  return typeof memberOf(x, 'kind') === 'string' && typeof memberOf(x, 'guard') === 'function';
}

function isFactory(x: unknown): x is Plugin<unknown> {
  return typeof x === 'function';
}

function metaOf(definition: KindDefinition<unknown>, plugin: unknown): unknown {
  return definition.metaOf === undefined ? memberOf(plugin, 'meta') : definition.metaOf(plugin);
}

/** The schema of `config`, for the kinds that have a configurable one: `driver`, `api`, nestable. */
function configSchemaOf(
  { kind, nestable }: KindDefinition<unknown>,
  plugin: unknown,
): ValueSchema | undefined {
  const configurable = kind === 'driver' || kind === 'api' || nestable === true;
  return configurable && hasConfig(plugin) ? plugin.config.schema : undefined;
}

function isPluginMeta(x: unknown): x is PluginMeta {
  return memberOf(x, 'label') !== undefined;
}

function hasConfig(x: unknown): x is Pick<Configurable<unknown>, 'config'> {
  return typeof memberOf(memberOf(x, 'config'), 'schema') === 'object';
}
