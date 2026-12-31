import { join } from 'node:path';

import type { BuiltGeneration, InstallCheck } from './built-generation.js';
import { findHostDependency } from './find-host-dependency.js';
import { readPackageLock } from './package-lock.js';

const invalid = (detail: string): InstallCheck => ({ status: 'invalid', detail });

/** What the package `name`, just installed into the generation, would be after the start (04 §9.3). */
export async function checkInstalled(
  { dir, assembly }: BuiltGeneration,
  name: string,
): Promise<InstallCheck> {
  if (name === 'kapsle') return invalid('`kapsle` is the daemon itself, not a plugin package');

  const host = await findHostDependency(dir, await readPackageLock(dir), name);
  if (host !== undefined) {
    const owner =
      host.owner === name ? `\`${name}\`` : `\`${host.owner}\`, which \`${name}\` depends on,`;
    const alias = host.key === host.name ? '' : ` as \`${host.key}\``;
    return invalid(
      `${owner} names \`${host.name}\`${alias} in \`${host.list}\`; only \`devDependencies\` may name it`,
    );
  }

  // by its directory: an earlier root may hold a package of the same name
  const root = join(dir, 'node_modules', name);
  const found = assembly.packages.find((pkg) => pkg.root === root);
  if (found === undefined) return invalid(`the package.json of \`${name}\` has no \`kapsle\` key`);
  return found.status === 'active'
    ? { status: 'active' }
    : { status: found.status, detail: found.detail };
}
