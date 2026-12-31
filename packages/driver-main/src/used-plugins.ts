import type { ControlSnapshot, InstanceKey } from '@kapsle/module-sdk';

import { SECTIONS } from './candidate.js';

export interface PluginName {
  readonly kind: string;
  readonly id: string;
}

/** The plugins one config entry names. */
export interface UsedPlugins {
  readonly key: InstanceKey;
  readonly source: 'static' | 'dynamic';
  /** The plugin of its `type`. */
  readonly type: PluginName;
  /** Those in its config, at any depth (04 §8). */
  readonly nested: readonly PluginName[];
}

/** What each entry the config shows uses, a left-out one too. */
export function usedPlugins({ config, nested }: ControlSnapshot): readonly UsedPlugins[] {
  return SECTIONS.flatMap((section) =>
    Object.entries(config[section]).map(([id, { entry, source }]) => {
      const key: InstanceKey = `${section}.${id}`;
      const type = { kind: section === 'apis' ? 'api' : 'driver', id: entry.type };
      return { key, source, type, nested: nested[key] ?? [] };
    }),
  );
}
