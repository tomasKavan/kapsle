import type { NotificationSpec } from '@kapsle/ui-sdk';

import type { PluginConflict } from '../plugin-list.js';

const targetOf = (conflict: PluginConflict): string =>
  conflict.kind === 'inspector-config'
    ? `${conflict.kind} for the ${conflict.forKind} ${conflict.for}`
    : `${conflict.kind} for ${conflict.for}`;

/** One notice per target, naming each plugin that is not used (34-02-03 §11). */
export function conflictNotices(conflicts: readonly PluginConflict[]): readonly NotificationSpec[] {
  const unused = new Map<string, string[]>();
  for (const conflict of conflicts) {
    const target = targetOf(conflict);
    unused.set(target, [...(unused.get(target) ?? []), `${conflict.id} (${conflict.package})`]);
  }
  return [...unused].map(([target, plugins]) => ({
    mode: 'sticky',
    tone: 'warning',
    title: { en: `More than one ${target}` },
    body: { en: `Not used: ${plugins.join(', ')}` },
  }));
}
