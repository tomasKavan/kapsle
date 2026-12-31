import { validRange } from 'semver';

import type { PackageSource } from './package-source.js';

/** docs.npmjs.com/cli/configuring-npm/package-json#name */
const MAX_NAME_LENGTH = 214;
/** An optional scope, then a name; both lower case, and neither starts with `.`, `_` or `-`. */
const NAME = /^(?:@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*$/;

/** Why `source` must not reach npm (04 §9.3: `bad-source`); `undefined` when it may. */
export function sourceProblem(source: PackageSource): string | undefined {
  if (!('npm' in source)) return undefined;
  const { name, version } = source.npm;
  if (name.length > MAX_NAME_LENGTH || !NAME.test(name)) {
    return `${JSON.stringify(name)} is not a valid package name`;
  }
  if (version !== undefined && validRange(version) === null) {
    return `${JSON.stringify(version)} is neither an exact version nor a range`;
  }
  return undefined;
}
