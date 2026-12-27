import type { UnitMap } from './unit-map.js';

/** Which unit to build: `map` as in simulator/03 §1, e.g. `patron/Patron_M527`. */
export interface MapRef {
  readonly map: string;
  /** Default 1. */
  readonly section?: number;
}

/**
 * Reads the CSV files of one section of a vendor map. Throws when there is no such map or section.
 *
 * @param mapsDir a directory laid out as `docs/dev/modbus-reg-map`, which is the default
 */
export function loadMap(ref: MapRef, mapsDir?: URL): UnitMap {
  throw new Error(`NotImplemented: loadMap(${ref.map}, ${String(mapsDir)})`);
}
