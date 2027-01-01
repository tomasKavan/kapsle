/**
 * All that `createHostIo` asks of the Raspberry Pi: the files and the commands of its kernel drivers
 * (test-rig/02 §2). Paths are absolute.
 */
export interface HostSystem {
  /** Rejects when there is no such file. */
  readFile(path: string): Promise<string>;
  /** Writes to a file that is there; it never creates one. */
  writeFile(path: string, content: string): Promise<void>;
  /** The names in a folder, in no order. Rejects when there is no such folder. */
  list(path: string): Promise<readonly string[]>;
  /**
   * Runs a command found on `PATH`, without a shell, and gives its stdout. Rejects with the message
   * of the command when it fails, is not installed or does not end in time.
   */
  run(command: string, args: readonly string[]): Promise<string>;
}
