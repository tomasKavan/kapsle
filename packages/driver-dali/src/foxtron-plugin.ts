import type { Plugin } from '@kapsle/module-sdk';

import type { DaliControllerFactory } from './dali-controller-factory.js';

/** The `dali-foxtron-ASCII` controller: one bus over a line, no config (18 §6). */
export const foxtronAsciiPlugin: Plugin<DaliControllerFactory<object>> = ({ Values }) => ({
  meta: { label: { en: 'Foxtron DALI (ASCII)' } },
  config: Values.struct({}),
  ctrlKind: 'dali-foxtron-ASCII',
  acceptsTransport: ['line'],
  create: () => {
    throw new Error('NotImplemented: dali-foxtron-ASCII');
  },
});
