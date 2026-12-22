/** What the runner hosts on the instance's own side, in either placement (02 §6, §8). */
export interface ModuleInstance<Config> {
  /** Async init that `createInstance` cannot do; it never waits for a peer. */
  configure(config: Config): Promise<void>;
  start(): Promise<void>;
  /** Stops taking on new work, so that work in flight can finish. */
  drain(): Promise<void>;
  /** Releases the resources. */
  stop(): Promise<void>;
  /** Absent: the runner stops the instance and creates a new one. */
  reload?(config: Config): Promise<void>;
  /** Releases what `nextConfig` will not need. */
  prepareReload?(nextConfig: Config): Promise<void>;
}
