import { readPackageLock } from './package-lock.js';

/** A direct dependency of a generation, as its `package-lock.json` records it. */
export interface DirectPackage {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
  /** What the generation depends on: a range, or `file:…`. */
  readonly saved: string;
}

/** The direct dependencies of the generation in `dir`; none while it has no lock. */
export async function readDirectPackages(dir: string): Promise<readonly DirectPackage[]> {
  const packages = await readPackageLock(dir);
  return Object.entries(packages['']?.dependencies ?? {}).flatMap(([name, saved]) => {
    const { version, integrity } = packages[`node_modules/${name}`] ?? {};
    return version === undefined || integrity === undefined
      ? []
      : [{ name, version, integrity, saved }];
  });
}
