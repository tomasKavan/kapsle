import type { PluginList } from './plugin-list.js';

/**
 * The control message each connection gets before the server hello (34 §3). The page reloads when
 * `build` is not the one of the `plugins.json` it loaded.
 */
// not an interface: only an alias fits the free keys of `Control`
export type InspectorControl = {
  readonly type: 'inspector';
  readonly build: PluginList['build'];
};
