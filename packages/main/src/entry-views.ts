// The `drivers` and `apis` of the `config` reading (03 §2.3).
import type { Entry, EntryView, PluginRegistry, Value } from '@kapsle/module-sdk';

import { entryHead, entrySchema } from './entry-schema.js';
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

/** One view per id as written, with no secret; an id in both files shows the static entry. */
export async function entryViews(input: EntryViewsInput): Promise<Record<string, EntryView>> {
  const { section, accepted, registry } = input;
  const revision = sectionOf(input.revision, section);
  const views = new Map<string, EntryView>();
  for (const [source, content] of [
    ['dynamic', input.dynamic],
    ['static', input.staticContent],
  ] as const) {
    for (const [id, written] of Object.entries(sectionOf(content, section))) {
      // one that is no mapping is only an issue
      if (!isMapping(written)) continue;
      const copy = Object.hasOwn(revision, id) ? revision[id] : undefined;
      const shown = await showEntry({
        key: `${section}.${id}`,
        source,
        entry: written,
        ...(copy !== undefined && isMapping(copy) ? { revisionEntry: copy } : {}),
        registry,
      });
      const entry = asEntry(shown);
      if (entry === undefined) continue;
      const state = accepted[id]?.source === source ? 'active' : 'left-out';
      views.set(id, { source, state, entry });
    }
  }
  return Object.fromEntries(views);
}

function sectionOf(content: Value | undefined, section: string): Mapping {
  const entries = content !== undefined && isMapping(content) ? content[section] : undefined;
  return entries !== undefined && isMapping(entries) ? entries : {};
}

/** A head member that is not valid is left out; its issue says why. No `type`, no entry. */
function asEntry(shown: Mapping): Entry | undefined {
  const members = Object.entries(shown).filter(([name, member]) => {
    if (name !== 'run' && name !== 'drivers') return true;
    return entryHead[name].safeParse(member).success;
  });
  return entrySchema.safeParse(Object.fromEntries(members)).data;
}
