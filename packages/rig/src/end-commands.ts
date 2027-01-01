/** The commands that move one end on the side of a DUT. A value is 0 or 1, or volts. */
export interface EndCommands {
  /** Runs once, before the first read or write. */
  readonly setMode?: string;
  readonly read: string;
  readonly write: (value: number) => string;
  /** `undefined` when the output of `read` holds no value. */
  readonly parse: (stdout: string) => number | undefined;
}
