/** A loop period of the driver (16 §2). */
export interface OnewireInterval {
  readonly intervalMs: number;
}

/** The `owserver` a `manual` instance connects to (16 §2). */
export interface OnewireTransportConfig {
  readonly kind: string;
  readonly host: string;
  readonly port: number;
  readonly timeoutMs?: number | undefined;
}

/** The body of an `onewire` entry (16 §2). */
export type OnewireConfig =
  | {
      /** The transport comes from `autogen-onewire.yaml` (16 §3). */
      readonly source: 'autogen';
      readonly discovery?: OnewireInterval | undefined;
      readonly scan?: OnewireInterval | undefined;
    }
  | {
      readonly source: 'manual';
      readonly transport: OnewireTransportConfig;
      readonly discovery?: OnewireInterval | undefined;
      readonly scan?: OnewireInterval | undefined;
    };
