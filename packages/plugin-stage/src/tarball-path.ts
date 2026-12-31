import { resolve } from 'node:path';

/** The path of the tarball `spec` names; `undefined` for a package from the registry. */
export function tarballPath(spec: string, dir: string): string | undefined {
  if (!spec.startsWith('file:') && !spec.endsWith('.tgz')) return undefined;
  // `file:/x`, `file:///x` and `file:x` are all valid for npm.
  return resolve(dir, spec.replace(/^file:(\/\/(?=\/))?/, ''));
}
