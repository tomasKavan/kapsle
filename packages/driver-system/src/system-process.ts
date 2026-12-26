import { Values, type ValueType } from '@kapsle/module-sdk';

/** One running process (17 §6). */
export interface Process {
  readonly pid: number;
  readonly name: string;
  /** CPU use during the call; 100 is one full core. */
  readonly cpuPct: number;
  readonly rssKb: number;
}

/** The value type of one entry of `processes`. */
export const Process: ValueType<Process> = Values.struct({
  pid: Values.uint32(),
  name: Values.string(),
  cpuPct: Values.float32(),
  rssKb: Values.uint32(),
});
