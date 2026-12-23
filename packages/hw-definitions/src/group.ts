import type { LocalizedText } from '@kapsle/module-sdk';

/** A group of a definition's channels (12 §4). */
export interface Group {
  readonly id: string;
  readonly label: LocalizedText;
}
