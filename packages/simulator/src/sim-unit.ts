import type { FaultKind, FaultOpts } from './fault.js';

/** One simulated Modbus unit, seen by name (simulator/01 §1). */
export interface SimUnit {
  /** Changes the world. A name is the map's `Content` column; values as in simulator/03 §2. */
  set(name: string, value: number | boolean): void;
  /** What the unit holds now, also after a master wrote it. */
  get(name: string): number | boolean;
  /** Calls `cb` on a master's write, not on `set`. */
  onWrite(cb: (name: string, value: number | boolean) => void): void;
  /** Spoils the next matching requests (simulator/01 §5). `bad-crc` throws on TCP. */
  fault(kind: FaultKind, opts?: FaultOpts): void;
  /** Answers nothing until `back()`. */
  gone(): void;
  back(): void;
}
