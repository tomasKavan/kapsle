/** The package an install put into the generation. */
export interface InstalledPackage {
  readonly name: string;
  readonly version: string;
  /** The sha512 npm wrote into the lock. */
  readonly integrity: string;
  /** The npm account that published the version. Absent for a file, or when the registry names none. */
  readonly publisher?: string;
}

/** What each run of npm needs besides its subject. */
export interface NpmRunOptions {
  readonly registry: string;
  /** For the whole call, the lookup of the publisher included. */
  readonly deadlineMs: number;
}

/**
 * Changes a generation with npm (04 §9.3). `dir` is the generation, directly in the user root. A
 * failed call rejects with an `NpmError`.
 */
export interface NpmRunner {
  /** `spec`: `name@version`, a `.tgz` or a `file:` source. */
  install(spec: string, dir: string, opts: NpmRunOptions): Promise<InstalledPackage>;
  /** Removes also the dependencies nobody needs any more. */
  remove(name: string, dir: string, opts: NpmRunOptions): Promise<void>;
}
