import type { KindDefinition } from '@kapsle/module-sdk';

import type { DaliControllerFactory } from './dali-controller-factory.js';

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;

/** Whether `mod` has the shape of a `DaliControllerFactory` whose `ctrlKind` is `id` (18 §3.1). */
export function isDaliControllerFactory(
  mod: unknown,
  id: string,
): mod is DaliControllerFactory<unknown> {
  return (
    isObject(mod) &&
    'meta' in mod &&
    isObject(mod.meta) &&
    'config' in mod &&
    isObject(mod.config) &&
    'ctrlKind' in mod &&
    mod.ctrlKind === id &&
    'acceptsTransport' in mod &&
    Array.isArray(mod.acceptsTransport) &&
    mod.acceptsTransport.every((kind) => kind === 'line' || kind === 'modbus') &&
    'create' in mod &&
    typeof mod.create === 'function'
  );
}

/** The `dali-controller` kind (18 §3). Its guard throws on anything but a factory of that id. */
export const daliControllerKind: KindDefinition<DaliControllerFactory<unknown>> = {
  kind: 'dali-controller',
  meta: { label: { en: 'DALI controller' } },
  nestable: true,
  guard: (mod, id) => {
    if (!isDaliControllerFactory(mod, id)) {
      throw new Error(`dali-controller "${id}": not a valid DaliControllerFactory of that id`);
    }
    return mod;
  },
};
