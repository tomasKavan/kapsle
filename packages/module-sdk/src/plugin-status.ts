/** The state of a plugin; `ok` and `load-failed` are as last resolved (04 §7). */
export type PluginStatus = 'unresolved' | 'ok' | 'load-failed' | 'unknown-kind';
