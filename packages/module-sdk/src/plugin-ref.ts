import type { Value } from '@kapsle/client';

/**
 * A plugin picked inside a module's config (04 §8). `config` stays plain data: the module decodes it
 * with that plugin's own value type.
 */
export type PluginRef = { readonly use: string; readonly config: Value };
