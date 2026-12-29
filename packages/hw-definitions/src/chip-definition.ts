import type { ChipFeature } from './chip-feature.js';

/** A 1-Wire chip file that passed every check (38 §5, 16 §4). */
export interface ChipDefinition {
  readonly id: string;
  readonly transport: 'onewire';
  readonly vendor: string;
  readonly device: string;
  readonly name: string;
  /** `familyCode` is in upper case, however it is written. */
  readonly identifies: { readonly familyCode: string };
  readonly features: readonly ChipFeature[];
}
