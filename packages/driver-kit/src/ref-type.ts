import type { Value } from '@kapsle/client';

import type { RefChoice } from './ref-choice.js';

/** The objects of one ref type, as the driver that consumes the selection knows them (09 §3.13). */
export interface RefType {
  list(filter: Value | undefined): Promise<readonly RefChoice[]>;
  /** Omitted: an id exists when it is in `list(filter)`. */
  has?(id: string | number, filter: Value | undefined): boolean;
}
