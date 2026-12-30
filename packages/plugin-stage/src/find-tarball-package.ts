import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { DirectPackage } from './direct-packages.js';

/**
 * The package an install of the tarball `file` put into a generation. The lock does not say it:
 * two uploads with one file name are both `file:upload.tgz` there.
 */
export async function findTarballPackage(
  file: string,
  before: readonly DirectPackage[],
  after: readonly DirectPackage[],
): Promise<DirectPackage | undefined> {
  const changed = after.filter((now) => !before.some((old) => isSame(old, now)));
  if (changed.length === 1) return changed[0];
  // The same tarball again changes nothing, but its content still names its package.
  const digest = createHash('sha512')
    .update(await readFile(file))
    .digest('base64');
  return after.find(({ integrity }) => integrity === `sha512-${digest}`);
}

function isSame(a: DirectPackage, b: DirectPackage): boolean {
  return (
    a.name === b.name &&
    a.version === b.version &&
    a.integrity === b.integrity &&
    a.saved === b.saved
  );
}
