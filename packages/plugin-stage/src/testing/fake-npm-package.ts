/** A package version the registry behind `FakeNpm` knows. */
export interface FakeNpmPackage {
  readonly name: string;
  readonly version: string;
  /** Path in the package → content. */
  readonly files: Readonly<Record<string, string>>;
  /** Absent: computed from `files`. */
  readonly integrity?: string;
  readonly publisher?: string;
}
