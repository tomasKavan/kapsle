/** The body of an `onboard` entry (14 §2). */
export type OnboardConfig =
  | {
      /** Transport and devices come from `autogen-onboard.yaml` (14 §3). */
      readonly source: 'autogen';
      /** Rate name → period in ms; overrides the driver's own defaults (14 §8). */
      readonly rates?: Readonly<Record<string, number>> | undefined;
    }
  | {
      readonly source: 'manual';
      readonly transport: {
        readonly kind: string;
        readonly host: string;
        readonly port: number;
        readonly timeoutMs?: number | undefined;
        readonly maxFailures?: number | undefined;
        readonly probeMs?: number | undefined;
      };
      readonly devices: readonly { readonly unit: number; readonly definition: string }[];
      /** Rate name → period in ms; overrides the driver's own defaults (14 §8). */
      readonly rates?: Readonly<Record<string, number>> | undefined;
    };
