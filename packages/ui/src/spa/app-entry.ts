import type { PluginEntry } from '../plugin-list.js';

/** An `inspector-app` of `plugins.json`. */
export type AppEntry = Extract<PluginEntry, { readonly kind: 'inspector-app' }>;
