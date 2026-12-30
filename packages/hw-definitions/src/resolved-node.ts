import type { ResolvedAddress } from './resolved-address.js';
import type { ResolvedOption } from './resolved-option.js';

/** A field or member of one channel, following the schema of its `DeviceType` (38 §4, §5). */
export type ResolvedNode =
  | { readonly type: 'value'; readonly read: ResolvedAddress; readonly write?: ResolvedAddress }
  | { readonly type: 'struct'; readonly members: Readonly<Record<string, ResolvedNode>> }
  | {
      readonly type: 'union';
      readonly tag: ResolvedValueNode;
      /** Only those of this channel. */
      readonly options: readonly ResolvedOption[];
      readonly variants: Readonly<Record<string, Readonly<Record<string, ResolvedNode>>>>;
    }
  | {
      /** A union without a tag register (38 §4). */
      readonly type: 'fixed';
      readonly variant: string;
      readonly members: Readonly<Record<string, ResolvedNode>>;
    }
  | {
      /** A union whose tag follows a value (38 §4). */
      readonly type: 'derived';
      readonly zero: string;
      readonly nonZero: string;
      /** Those of `zero` and `nonZero`, one member each. */
      readonly variants: Readonly<Record<string, Readonly<Record<string, ResolvedValueNode>>>>;
    }
  | { readonly type: 'method'; readonly write: ResolvedAddress };

/** A node holding one value, such as the tag of a union. */
export type ResolvedValueNode = Extract<ResolvedNode, { type: 'value' }>;
