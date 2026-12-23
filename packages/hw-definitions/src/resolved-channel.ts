import type { LocalizedText } from '@kapsle/module-sdk';

import type { ResolvedNode } from './resolved-node.js';

/** One channel of a feature (38 §5). */
export interface ResolvedChannel {
  /** The tail number (12 §4). */
  readonly nn: number;
  /** `{n}` is filled in, `{unit}` is left to the binder. */
  readonly label?: LocalizedText;
  /** Keyed by `DeviceType` field, `@` included. */
  readonly fields: Readonly<Record<string, ResolvedNode>>;
}
