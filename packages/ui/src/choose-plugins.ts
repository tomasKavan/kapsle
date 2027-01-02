import { join } from 'node:path';

import type { Logger } from '@kapsle/module-sdk';

import type { LoadedPlugin } from './load-plugins.js';
import type { PluginConflict, Target } from './plugin-list.js';

export interface ChosenPlugins {
  readonly used: readonly LoadedPlugin[];
  /** Not used: another plugin has the same target. */
  readonly conflicts: readonly PluginConflict[];
}

/** The plugins with one target. */
interface Rivals {
  readonly target: Target;
  readonly plugins: LoadedPlugin[];
}

/** The `node_modules` a package is in; the name of a scoped one is two directories. */
function nodeModulesOf(at: { readonly package: string; readonly root: string }): string {
  return join(at.root, ...at.package.split('/').map(() => '..'));
}

function keyOf(target: Target): string {
  const forKind = target.kind === 'inspector-config' ? target.forKind : undefined;
  return JSON.stringify([target.kind, target.for, forKind]);
}

/** The targets more than one plugin has. */
function rivalsOf(plugins: readonly LoadedPlugin[]): readonly Rivals[] {
  const byTarget = new Map<string, Rivals>();
  for (const plugin of plugins) {
    const { subject } = plugin;
    // an app has no target
    if (subject.kind === 'inspector-app') continue;
    const key = keyOf(subject);
    const rivals = byTarget.get(key) ?? { target: subject, plugins: [] };
    rivals.plugins.push(plugin);
    byTarget.set(key, rivals);
  }
  return [...byTarget.values()].filter((rivals) => rivals.plugins.length > 1);
}

const namesOf = (plugins: readonly LoadedPlugin[]): readonly string[] =>
  plugins.map((plugin) => `${plugin.id} (${plugin.package})`);

/**
 * Settles the plugins with one target (34-02-03 §7): the one of a built-in package is used, without
 * one none is. The log names each such target and every plugin for it.
 *
 * @param host the package `@kapsle/ui`: one in the same `node_modules` is built in
 * @throws Error naming them when plugins of two built-in packages have one target
 */
export function choosePlugins(
  plugins: readonly LoadedPlugin[],
  host: { readonly package: string; readonly root: string },
  log: Logger,
): ChosenPlugins {
  const builtInRoot = nodeModulesOf(host);
  const unused = new Map<LoadedPlugin, PluginConflict>();
  for (const { target, plugins: rivals } of rivalsOf(plugins)) {
    const builtIn = rivals.filter((plugin) => nodeModulesOf(plugin) === builtInRoot);
    if (builtIn.length > 1) {
      const names = namesOf(builtIn).join(', ');
      throw new Error(`built-in plugins with one target ${JSON.stringify(target)}: ${names}`);
    }
    const [used] = builtIn;
    log.warn('Inspector plugins with one target', {
      target,
      plugins: namesOf(rivals),
      used: used?.id ?? null,
    });
    for (const plugin of rivals) {
      if (plugin === used) continue;
      unused.set(plugin, { ...target, id: plugin.id, package: plugin.package });
    }
  }
  return {
    used: plugins.filter((plugin) => !unused.has(plugin)),
    conflicts: [...unused.values()],
  };
}
