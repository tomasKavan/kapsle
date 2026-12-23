import type { Issue } from '@kapsle/module-sdk';

import type { ResolvedBlock } from './resolved-block.js';

/** What resolving one channel of a feature needs and collects. */
export interface ChannelContext {
  /** Counted from 0 within the feature. */
  readonly channel: number;
  readonly blocks: readonly ResolvedBlock[];
  readonly issues: Issue[];
}
