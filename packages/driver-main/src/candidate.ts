import type { ConfigReading, Entry, Issue, Value } from '@kapsle/module-sdk';
import { z } from 'zod';

import type { Changeset, EntryChanges } from './changeset.js';
import type { KeptFile } from './kept-file.js';

export const SECTIONS = ['drivers', 'apis'] as const;
export type Section = (typeof SECTIONS)[number];

/** The dynamic entries `main` is to check or write (03 §3.1). */
export type Candidate = Readonly<Record<Section, Readonly<Record<string, Entry>>>>;

// the head of 03 §2.2; the body is open
const entrySchema = z.looseObject({
  type: z.string(),
  run: z.enum(['worker_thread', 'child_process']).optional(),
  drivers: z.array(z.string()).optional(),
});

const isEntry = (value: Value): value is Entry => entrySchema.safeParse(value).success;

/** The entry the reading shows as dynamic under `id`. */
export function shownEntry(
  reading: ConfigReading,
  section: Section,
  id: string,
): Entry | undefined {
  const views = reading[section];
  const view = Object.hasOwn(views, id) ? views[id] : undefined;
  return view?.source === 'dynamic' ? view.entry : undefined;
}

const isStatic = (reading: ConfigReading, section: Section, id: string): boolean =>
  Object.hasOwn(reading[section], id) && reading[section][id]?.source === 'static';

function staticIssue(section: Section, id: string): Issue {
  const message = { en: `\`${id}\` is in the static file, which only a hand edit changes` };
  return { path: [section, id], code: 'rule', rule: 'static-entry', message };
}

function changedSection(
  reading: ConfigReading,
  section: Section,
  changes: EntryChanges = {},
): { readonly entries: Record<string, Entry>; readonly issues: Issue[] } {
  const entries = new Map<string, Entry>();
  for (const [id, view] of Object.entries(reading[section])) {
    if (view.source === 'dynamic') entries.set(id, view.entry);
  }
  const issues: Issue[] = [];
  for (const id of changes.remove ?? []) {
    if (isStatic(reading, section, id)) issues.push(staticIssue(section, id));
    else entries.delete(id);
  }
  for (const [id, entry] of Object.entries(changes.set ?? {})) {
    if (isStatic(reading, section, id)) issues.push(staticIssue(section, id));
    else entries.set(id, entry);
  }
  return { entries: Object.fromEntries(entries), issues };
}

/** The reading's dynamic entries with `changes` (03 §3.1). A static id in them is an issue. */
export function changedCandidate(
  reading: ConfigReading,
  changes: Changeset,
): { readonly candidate: Candidate; readonly issues: readonly Issue[] } {
  const drivers = changedSection(reading, 'drivers', changes.drivers);
  const apis = changedSection(reading, 'apis', changes.apis);
  return {
    candidate: { drivers: drivers.entries, apis: apis.entries },
    issues: [...drivers.issues, ...apis.issues],
  };
}

/** A kept revision as a candidate, without what would block a rollback to it (03 §3.3). */
export function keptCandidate(reading: ConfigReading, kept: KeptFile): Candidate {
  const usable = (section: Section): Record<string, Entry> =>
    Object.fromEntries(
      Object.entries(kept[section]).flatMap(([id, entry]) =>
        !isStatic(reading, section, id) && isEntry(entry) ? [[id, entry] as const] : [],
      ),
    );
  return { drivers: usable('drivers'), apis: usable('apis') };
}
