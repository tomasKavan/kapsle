import { createHash } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { InstalledPackage, NpmRunner, NpmRunOptions } from './npm-runner.js';
import type { PackageSource } from './package-source.js';

/** Installs the package of `source` into the generation in `dir` (04 §9.3). */
export async function installSource(
  npm: NpmRunner,
  source: PackageSource,
  dir: string,
  opts: NpmRunOptions,
): Promise<InstalledPackage> {
  if ('npm' in source) {
    const { name, version = 'latest' } = source.npm;
    return npm.install(`${name}@${version}`, dir, opts);
  }
  // npm records the file name, so other bytes get another one
  const digest = createHash('sha256').update(source.tarball).digest('hex');
  const file = join(dir, `upload-${digest}.tgz`);
  try {
    await writeFile(file, source.tarball);
    return await npm.install(file, dir, opts);
  } finally {
    await rm(file, { force: true });
  }
}
