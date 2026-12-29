import type { AutogenSystem } from './autogen-system.js';

/**
 * One run of `autogen` (14 §4). `args` are those after the program's path. Returns the exit code:
 * not zero when refused, and then nothing was written.
 */
export function runAutogen(args: readonly string[], system: AutogenSystem): Promise<number> {
  return Promise.reject(
    new Error(`NotImplemented: runAutogen ${args.join(' ')} at ${system.now().toISOString()}`),
  );
}
