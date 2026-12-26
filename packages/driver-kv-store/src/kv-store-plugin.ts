import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { KvStoreConfig } from './kv-store-config.js';

/** The `kv-store` driver (10). */
export const kvStorePlugin: Plugin<ModuleDescriptor<KvStoreConfig>> = ({ Values }) => ({
  meta: { label: { en: 'Key-value store' } },
  config: Values.struct({ path: Values.string({ default: '/var/lib/kapsle/kv/kv.db' }) }),
  declaredResources: () => {
    throw new Error('NotImplemented');
  },
  isConfigEqual: () => {
    throw new Error('NotImplemented');
  },
  createInstance: () => {
    throw new Error('NotImplemented');
  },
});
