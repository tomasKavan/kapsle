import type { Plugin } from '@kapsle/module-sdk';

import type { HwDefinition } from './hw-definition.js';

/** The factory of an `hw-definition` plugin (04 §5.1a). */
export type HwDefinitionPlugin = Plugin<HwDefinition>;
