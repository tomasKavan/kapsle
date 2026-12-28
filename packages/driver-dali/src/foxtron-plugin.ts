import type { Plugin } from '@kapsle/module-sdk';

import type { DaliControllerFactory } from './dali-controller-factory.js';
import { FoxtronController } from './foxtron-controller.js';

/** The `dali-foxtron-ASCII` controller: one bus over a line, no config (18 §6). */
export const foxtronAsciiPlugin: Plugin<DaliControllerFactory<object>> = ({ Values }) => ({
  meta: { label: { en: 'Foxtron DALI (ASCII)' } },
  config: Values.struct({}),
  ctrlKind: 'dali-foxtron-ASCII',
  acceptsTransport: ['line'],
  create: (transport, _config, deps) => {
    // `acceptsTransport` keeps a Modbus one away; this narrows the type.
    if (!('onData' in transport)) throw new Error('dali-foxtron-ASCII needs a line transport');
    return new Map([[0, new FoxtronController(transport, deps)]]);
  },
});
