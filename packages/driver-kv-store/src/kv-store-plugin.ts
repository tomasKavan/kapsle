import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { KvStoreConfig } from './kv-store-config.js';
import { KvStoreInstance } from './kv-store-instance.js';
import { secretsPath } from './secrets-path.js';

/** The `kv-store` driver (10). */
export const kvStorePlugin: Plugin<ModuleDescriptor<KvStoreConfig>> = ({ Values }) => ({
  meta: { label: { en: 'Key-value store' } },
  config: Values.struct({ path: Values.string({ default: '/var/lib/kapsle/kv/kv.db' }) }),
  declaredResources: ({ path }) => [`file:${path}`, `file:${secretsPath(path)}`],
  isConfigEqual: (prev, next) => prev.path === next.path,
  createInstance: (ctx) => new KvStoreInstance(ctx),
});
