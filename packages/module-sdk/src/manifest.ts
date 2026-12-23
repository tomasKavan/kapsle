/** Where a plugin or a kind definition is (04 §6.1). Plain strings, nothing loaded. */
export interface ManifestEntry {
  readonly package: string;
  /** The ES module, relative to `root`. */
  readonly path: string;
  /** Left out when the package's manifest leaves it out, which means `default`. */
  readonly export?: string;
  /** From the package's `package.json`. */
  readonly version: string;
  /** The package's directory. */
  readonly root: string;
}

/** What assembly found in the active packages (04 §6.1). */
export interface Manifest {
  /** By kind: its `KindDefinition`, and where the kind's ids hold their namespace (04 §4). */
  readonly kinds: ReadonlyMap<string, ManifestEntry & { readonly namespaceSegment?: number }>;
  /** By kind, then id. Only kinds of `kinds` are here. */
  readonly plugins: ReadonlyMap<string, ReadonlyMap<string, ManifestEntry>>;
}
