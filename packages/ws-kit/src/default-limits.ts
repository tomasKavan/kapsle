import type { Limits } from '@kapsle/client';

/** 33 §11 */
export const DEFAULT_LIMITS: Limits = {
  maxMessageBytes: 2 ** 20,
  maxSubscriptions: 10_000,
  defaultTimeoutMs: 5_000,
  maxTimeoutMs: 600_000,
};
