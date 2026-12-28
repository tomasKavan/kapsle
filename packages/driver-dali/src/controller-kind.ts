import type { KindDefinition } from '@kapsle/module-sdk';

import type { DaliControllerFactory } from './dali-controller-factory.js';

/** Whether `mod` has the shape of a `DaliControllerFactory` whose `ctrlKind` is `id` (18 §3.1). */
export function isDaliControllerFactory(
  mod: unknown,
  id: string,
): mod is DaliControllerFactory<unknown> {
  throw new Error(`NotImplemented: isDaliControllerFactory ${id} ${typeof mod}`);
}

/** The `dali-controller` kind (18 §3). Its guard throws on anything but a factory of that id. */
export const daliControllerKind: KindDefinition<DaliControllerFactory<unknown>> = {
  kind: 'dali-controller',
  meta: { label: { en: 'DALI controller' } },
  nestable: true,
  guard: (_mod, id) => {
    throw new Error(`NotImplemented: dali-controller "${id}"`);
  },
};
