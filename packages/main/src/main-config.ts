import type { Level, Value } from '@kapsle/module-sdk';

/** `main.logging` (07 §3). */
export interface LoggingConfig {
  readonly level: Level;
  readonly file?: string;
  readonly pretty: boolean;
}

/** `main:`, with its defaults filled in (02 §7 step 3). Only the static file holds it. */
export interface MainConfig {
  /** Absent: stdout/journald only, at `info`. */
  readonly logging?: LoggingConfig;
  readonly dynamicConfig: boolean;
  readonly keepRevisions: number;
  readonly plugins: {
    readonly registry: string;
    readonly locked: boolean;
    /** Name to npm spec; needs `locked` (04 §9.5). */
    readonly packages?: Readonly<Record<string, string>>;
  };
  readonly bootstrap?: {
    readonly enabled: 'off' | 'auto' | 'always';
    /** Everything but `enabled`: api-bootstrap's own, unchecked here (03). */
    readonly body: Readonly<Record<string, Value>>;
  };
}
