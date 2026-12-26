/** One configured log source (17 §7.1). */
export interface LogSourceConfig {
  readonly id: string;
  readonly kind: string;
  readonly path: string;
  readonly parse: string;
}

/** The config of a `system` driver (17 §7.1). */
export interface SystemConfig {
  readonly log?: { readonly sources: readonly LogSourceConfig[] } | undefined;
}
