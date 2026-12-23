/** Which boards a definition is for (38 §3.1). */
export interface Identifies {
  readonly models?: readonly string[];
  /** Two hex digits each. */
  readonly boardCodes?: readonly string[];
  readonly hardwareId?: number;
  /** The lowest firmware the definition is valid for. */
  readonly minFirmware?: number;
}
