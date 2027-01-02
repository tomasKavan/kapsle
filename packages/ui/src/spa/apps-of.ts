import type { PluginList } from '../plugin-list.js';
import type { AppEntry } from './app-entry.js';

/** The apps of `plugins.json`. */
export function appsOf({ plugins }: Pick<PluginList, 'plugins'>): readonly AppEntry[] {
  return plugins.filter((plugin) => plugin.kind === 'inspector-app');
}
