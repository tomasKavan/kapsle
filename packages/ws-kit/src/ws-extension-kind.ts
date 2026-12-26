import type { KindDefinition } from '@kapsle/module-sdk';

import type { WsExtensionDescriptor } from './ws-extension-descriptor.js';
import type { WsKit } from './ws-kit.js';

/** The `ws-extension` kind (04 §5.2). Its guard throws on anything but a `WsExtensionDescriptor`. */
export const wsExtensionKind: KindDefinition<WsExtensionDescriptor<unknown>, WsKit> = {
  kind: 'ws-extension',
  meta: { label: { en: 'WS extension' } },
  nestable: true,
  guard: () => {
    throw new Error('NotImplemented');
  },
  kit: () => {
    throw new Error('NotImplemented');
  },
};
