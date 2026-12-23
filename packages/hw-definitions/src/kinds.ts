import type { KindDefinition } from '@kapsle/module-sdk';

import type { HwDefinition } from './hw-definition.js';

/** The `hw-definition` kind (38 §2). Its guard throws on a `file` outside the package. */
export const hwDefinitionKind: KindDefinition<HwDefinition> = {
  kind: 'hw-definition',
  meta: { label: { en: 'Hardware definition' } },
  guard: (mod, id) => {
    throw new Error(`NotImplemented: hw-definition guard of "${id}" (${typeof mod})`);
  },
};
