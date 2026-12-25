import type { LocalizedText } from '@kapsle/client';

/** One object a `ref` value may name (09 §3.13). */
export interface RefChoice {
  readonly id: string | number;
  readonly label: LocalizedText;
  /** Where the object sits, e.g. `'Ground / Hall'`. */
  readonly path?: string;
}
