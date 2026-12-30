/** How a command ended. `not-found`: there is no such program. */
export type CommandResult =
  | { readonly ok: true; readonly stdout: string }
  | { readonly ok: false; readonly kind: 'not-found' | 'failed'; readonly message: string };

/**
 * All that `autogen` (14 §4) asks of the system. Its own definition catalog is not part of it: the
 * program reads that from its package.
 */
export interface AutogenSystem {
  /** `undefined`: there is no such file. Another failure rejects. */
  readFile(path: string): Promise<string | undefined>;
  exists(path: string): Promise<boolean>;
  /** A new file, readable by its owner only until `setMode`. */
  writeFile(path: string, content: string): Promise<void>;
  setOwner(path: string, owner: string, group: string): Promise<void>;
  setMode(path: string, mode: number): Promise<void>;
  /** Replaces `to` atomically. */
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** `command` is a name looked up on `PATH`, or an absolute path. */
  run(command: string, args: readonly string[]): Promise<CommandResult>;
  /** Calendar time, for `generatedAt`. */
  now(): Date;
  /** One line to the person who runs the program. */
  report(line: string): void;
}
