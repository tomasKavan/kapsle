import type { LocalizedText } from '@kapsle/client';

import type { Brand } from './brand.js';

/** A driver's own id of a group, such as `2/ro` (09 §3.8). */
export type GroupId = Brand<string, 'GroupId'>;

/** The one constructor of a `GroupId`. */
export function groupId(value: string): GroupId {
  throw new Error('NotImplemented', { cause: value });
}

/** How a UI arranges a driver's devices (09 §3.8). */
export interface GroupEntry {
  readonly label: LocalizedText;
  /** At most two levels: a parent has no parent. */
  readonly parent?: GroupId;
  /** Lower first, then by label. */
  readonly order?: number;
}
