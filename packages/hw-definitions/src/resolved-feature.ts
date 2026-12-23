import type { ResolvedChannel } from './resolved-channel.js';

/** A feature with one entry per channel (38 §5). */
export interface ResolvedFeature {
  readonly kind: string;
  readonly group?: string;
  readonly channels: readonly ResolvedChannel[];
}
