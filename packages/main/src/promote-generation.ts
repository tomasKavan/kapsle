import type { CalendarClock, Logger } from '@kapsle/module-sdk';

/** What promotion at startup works on. */
export interface PromoteGenerationInput {
  /** Holds `plugins/`, the user root (04 §9.2). */
  readonly stateDir: string;
  /** Gets the reason of a refused generation. */
  readonly log: Logger;
  /** Tells the age of a `.building-*`. */
  readonly calendar: CalendarClock;
}

/**
 * Makes a staged `next` generation `current`, or refuses it, and then cleans up (04 §9.2).
 * Run at startup, before assembly. It never waits for the lock.
 */
export function promoteGeneration(input: PromoteGenerationInput): Promise<void> {
  throw new Error(`NotImplemented: promoteGeneration(${input.stateDir})`);
}
