import type { KindDefinition } from '@kapsle/module-sdk';
import { z } from 'zod';

import type { WsExtensionDescriptor } from './ws-extension-descriptor.js';
import type { WsKit } from './ws-kit.js';
import { ws } from './ws.js';

const func = z.custom((value) => typeof value === 'function');

/** Duck-typed: a plugin holds no code of the host (04 §5.1). */
const descriptor = z.object({
  meta: z.object({ label: z.looseObject({ en: z.string() }) }),
  config: z.object({ codec: z.object({ decode: func }), schema: z.looseObject({}) }),
  role: z.exactOptional(z.literal('auth')),
  needsPublicUrl: z.exactOptional(z.literal(true)),
  create: func,
  rules: z.exactOptional(func),
  declaredLinks: z.exactOptional(func),
  declaredResources: z.exactOptional(func),
});

function isDescriptor(mod: unknown): mod is WsExtensionDescriptor<unknown> {
  return descriptor.safeParse(mod).success;
}

/** The `ws-extension` kind (04 §5.2). Its guard throws on anything but a `WsExtensionDescriptor`. */
export const wsExtensionKind: KindDefinition<WsExtensionDescriptor<unknown>, WsKit> = {
  kind: 'ws-extension',
  meta: { label: { en: 'WS extension' } },
  nestable: true,
  guard: (mod, id) => {
    if (!isDescriptor(mod)) {
      throw new Error(`ws-extension "${id}": not a valid WsExtensionDescriptor`);
    }
    return mod;
  },
  kit: () => ({ ws }),
};
