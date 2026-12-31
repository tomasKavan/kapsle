import type { Assembly, ControlSnapshot, InstanceKey } from '@kapsle/module-sdk';

import { holdsPlugin } from './holds-plugin.js';
import { usedPlugins, type PluginName } from './used-plugins.js';

/** A change of the packages that the restart would activate. */
export interface AssemblyChange {
  /** What runs, not what is staged already. */
  readonly running: Assembly;
  readonly after: Assembly;
  readonly snapshot: ControlSnapshot;
  /** The names of the user packages the change is about. */
  readonly packages: ReadonlySet<string>;
}

/** The config entries a change of the packages touches; each key once. */
export interface AffectedEntries {
  /** Their type or nested plugin is in one of `packages`, before or after, or is lost. */
  readonly usedBy: readonly InstanceKey[];
  /** Static entries whose `type` is lost: with one, the change is refused as `in-use`. */
  readonly inUse: readonly InstanceKey[];
}

const isThere = ({ manifest }: Assembly, { kind, id }: PluginName): boolean =>
  manifest.plugins.get(kind)?.has(id) === true;

/**
 * The one rule of 03 §2.5 for every change of the packages: a plugin is lost when it is there now
 * and not after the restart, whichever package it is in.
 */
export function affectedEntries(change: AssemblyChange): AffectedEntries {
  const { running, after, snapshot, packages } = change;
  const isLost = (plugin: PluginName): boolean =>
    isThere(running, plugin) && !isThere(after, plugin);
  // another root may hold a copy of the same name, which the change does not touch
  const isChanged = (plugin: PluginName): boolean =>
    [running, after].some((assembly) =>
      assembly.packages.some(
        (pkg) =>
          pkg.source === 'user' && packages.has(pkg.name) && holdsPlugin(assembly, pkg, plugin),
      ),
    );

  const entries = usedPlugins(snapshot);
  return {
    usedBy: entries
      .filter(({ type, nested }) =>
        [type, ...nested].some((plugin) => isChanged(plugin) || isLost(plugin)),
      )
      .map(({ key }) => key),
    inUse: entries
      .filter(({ source, type }) => source === 'static' && isLost(type))
      .map(({ key }) => key),
  };
}
