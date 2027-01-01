import type { RigFile } from './rig-file.js';

/** A checked file, or everything that is wrong with it. */
export type ParsedRigFile =
  | { readonly ok: true; readonly value: RigFile }
  | {
      readonly ok: false;
      /** One line per problem; each names the entry, e.g. `wires[3]: …`, and the bad name. */
      readonly problems: readonly string[];
    };

/**
 * Parses and checks `rig.yaml` (test-rig/02 §1).
 *
 * @param text the content of the file
 */
export function parseRigFile(text: string): ParsedRigFile {
  throw new Error(`NotImplemented: parseRigFile of ${String(text.length)} characters`);
}
