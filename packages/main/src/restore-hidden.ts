import { isDeepStrictEqual } from 'node:util';
import { issueMessage } from '@kapsle/module-sdk';
import type { InstanceKey, Issue, PluginRegistry, Value } from '@kapsle/module-sdk';

import { isMapping, type Mapping } from './mapping.js';
import { isSecretRef } from './secret-ref.js';
import { splitKey } from './split-key.js';

/** One entry of a candidate, as it was sent back. */
export interface RestoreHiddenInput {
  readonly key: InstanceKey;
  readonly entry: Mapping;
  /** The entry of `key` in the dynamic file now; left out for a new one. */
  readonly current?: Mapping;
  /** Not read: a nested config is told by its `use`, also where no schema describes it. */
  readonly registry: PluginRegistry;
}

/** The entry to check and write. */
export interface RestoredEntry {
  readonly entry: Mapping;
  /** `sensitive-missing` for each `hidden` with no value; paths start at `[section, id]`. */
  readonly issues: readonly Issue[];
}

/**
 * Puts what `current` has in place of each `{ $secret: hidden }`, before the check (03 §4). The
 * place, the `type` and, in a nested config, the `use` must be the same.
 */
export function restoreHidden(input: RestoreHiddenInput): Promise<RestoredEntry> {
  const { key, entry, current } = input;
  const issues: Issue[] = [];
  const file = current?.['type'] === entry['type'] ? current : undefined;
  const restored = restoreMembers(entry, file, splitKey(key), issues);
  return Promise.resolve({ entry: restored, issues });
}

function restoreMembers(
  sent: Mapping,
  file: Value | undefined,
  path: Issue['path'],
  issues: Issue[],
): Mapping {
  const held = isMapping(file) ? file : {};
  const sameUse = isDeepStrictEqual(sent['use'], held['use']);
  return Object.fromEntries(
    Object.entries(sent).map(([name, member]) => {
      const there = Object.hasOwn(held, name) && (name !== 'config' || sameUse);
      const before = there ? held[name] : undefined;
      return [name, restore(member, before, [...path, name], issues)];
    }),
  );
}

function restore(
  sent: Value,
  file: Value | undefined,
  path: Issue['path'],
  issues: Issue[],
): Value {
  if (isSecretRef(sent) && sent.$secret === 'hidden') {
    if (file !== undefined) return file;
    const code = 'sensitive-missing';
    issues.push({ path, code, message: issueMessage({ code }) });
    return sent;
  }
  if (Array.isArray(sent)) {
    const items: readonly Value[] = sent;
    const held: readonly Value[] = Array.isArray(file) ? file : [];
    return items.map((item, index) => restore(item, held[index], [...path, index], issues));
  }
  return isMapping(sent) ? restoreMembers(sent, file, path, issues) : sent;
}
