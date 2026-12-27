/** One simulated Modbus unit, seen by name (simulator/01 §1). */
export interface SimUnit {
  /** Changes the world. A name is the map's `Content` column; values as in simulator/03 §2. */
  set(name: string, value: number | boolean): void;
  /** What the unit holds now, also after a master wrote it. */
  get(name: string): number | boolean;
}
