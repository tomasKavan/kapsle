// The `drivers` and `apis` of the `config` reading (03 §2.3) and the plugins nested in them (§2.2).
import type {
  ControlSnapshot,
  EntryView,
  InstanceKey,
  PluginRegistry,
  Value,
} from '@kapsle/module-sdk';

import { entrySchema } from './entry-schema.js';
import type { EntrySource } from './merge-config.js';
import { isMapping, type Mapping } from './mapping.js';
import { showEntry } from './show-entry.js';

export interface EntryViewsInput {
  readonly section: 'drivers' | 'apis';
  /** The files as written; `dynamic` and the revision copy only when the dynamic file is read. */
  readonly staticContent: Value;
  readonly dynamic: Value | undefined;
  readonly revision: Value | undefined;
  /** The instances of the section that are not left out. */
  readonly accepted: Readonly<Record<string, { readonly source: EntrySource }>>;
  readonly registry: PluginRegistry;
}

type NestedPlugin = ControlSnapshot['nested'][InstanceKey][number];

export interface EntryViews {
  /** One view per id as written, with no secret; an id in both files shows the static entry. */
  readonly views: Record<string, EntryView>;
  /** The plugins nested in each entry of `views`, each named once. */
  readonly nested: ControlSnapshot['nested'];
}

export async function entryViews(input: EntryViewsInput): Promise<EntryViews> {
  const { section, accepted, registry } = input;
  const revision = sectionOf(input.revision, section);
  const views = new Map<string, EntryView>();
  const nested = new Map<InstanceKey, readonly NestedPlugin[]>();
  for (const [source, content] of [
    ['dynamic', input.dynamic],
    ['static', input.staticContent],
  ] as const) {
    for (const [id, written] of Object.entries(sectionOf(content, section))) {
      // one that is no mapping is only an issue
      if (!isMapping(written)) continue;
      const copy = Object.hasOwn(revision, id) ? revision[id] : undefined;
      const key: InstanceKey = `${section}.${id}`;
      const plugins: NestedPlugin[] = [];
      const shown = await showEntry({
        key,
        source,
        entry: written,
        ...(copy !== undefined && isMapping(copy) ? { revisionEntry: copy } : {}),
        registry,
        onPlugin: (kind, use) => {
          const named = plugins.some((plugin) => plugin.kind === kind && plugin.id === use);
          if (!named) plugins.push({ kind, id: use });
        },
      });
      // one that is no `Entry` is only an issue: a hand edit removes it (03 §3.1)
      const entry = entrySchema.safeParse(shown).data;
      if (entry === undefined) continue;
      const state = accepted[id]?.source === source ? 'active' : 'left-out';
      views.set(id, { source, state, entry });
      // a static entry without one must not keep those of the dynamic entry it replaces
      if (plugins.length > 0) nested.set(key, plugins);
      else nested.delete(key);
    }
  }
  return { views: Object.fromEntries(views), nested: Object.fromEntries(nested) };
}

function sectionOf(content: Value | undefined, section: string): Mapping {
  const entries = content !== undefined && isMapping(content) ? content[section] : undefined;
  return entries !== undefined && isMapping(entries) ? entries : {};
}
