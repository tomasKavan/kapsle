import type { LocalizedText } from '@kapsle/client';

/** A button of the page header or of a banner (34-02-03 §5). */
export interface PageAction {
  readonly id: string;
  readonly label: LocalizedText;
  readonly icon?: string;
  readonly primary?: true;
  run(): void;
}
