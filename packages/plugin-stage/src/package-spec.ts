/** `name@version`, taken apart. */
export interface PackageSpec {
  readonly name: string;
  readonly version?: string;
}

/** Splits `name@version`; the `@` of a scope is part of the name. */
export function splitPackageSpec(spec: string): PackageSpec {
  const at = spec.indexOf('@', 1);
  return at === -1 ? { name: spec } : { name: spec.slice(0, at), version: spec.slice(at + 1) };
}
