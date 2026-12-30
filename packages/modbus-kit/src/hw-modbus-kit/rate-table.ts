import type { Millis } from '@kapsle/module-sdk';

/** The scan intervals by rate name, from the owning driver's config (12 §13). */
export type RateTable = Readonly<Record<string, Millis>>;
