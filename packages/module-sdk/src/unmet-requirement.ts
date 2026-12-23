import { satisfies } from 'semver';

/** Why one of the `requires` of a package is not met (04 §3), or `undefined`. */
export function unmetRequirement(
  requires: Readonly<Record<string, string>>,
  kapsleVersion: string,
  /** By name: the version of each active package. */
  versions: ReadonlyMap<string, string>,
): string | undefined {
  for (const [name, range] of Object.entries(requires)) {
    const version = name === 'kapsle' ? kapsleVersion : versions.get(name);
    if (version === undefined) {
      return `requires \`${name}\` ${range}, but no active package has that name`;
    }
    if (!satisfies(version, range, { includePrerelease: true })) {
      return `requires \`${name}\` ${range}, but it is ${version}`;
    }
  }
  return undefined;
}
