import type { Census } from './census.js';
import type { Group } from './group.js';
import type { Identifies } from './identifies.js';
import type { RawFeature } from './raw-feature.js';
import type { ResolvedBlock } from './resolved-block.js';

/** A definition file that passed every check needing no `DeviceType` (38 §5). */
export interface UnresolvedDefinition {
  readonly id: string;
  readonly transport: 'modbus';
  readonly vendor: string;
  readonly device: string;
  readonly name: string;
  /** A `modbus-handshake` plugin name, or `none`. */
  readonly handshake: string;
  /** Empty when the file has none. */
  readonly identifies: Identifies;
  readonly census?: Census;
  readonly blocks: readonly ResolvedBlock[];
  /** Empty when the file has none. */
  readonly groups: readonly Group[];
  readonly features: readonly RawFeature[];
}
