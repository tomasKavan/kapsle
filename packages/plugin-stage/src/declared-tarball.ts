import { tarballIntegrity } from './tarball-integrity.js';
import { tarballPath } from './tarball-path.js';

/** A declared tarball as it is now, or why it cannot be read. */
export type DeclaredTarball =
  | { readonly ok: true; readonly integrity: string }
  | { readonly ok: false; readonly reason: string };

/** Whether a declared spec is a tarball on this machine, not a package of the registry (04 §9.5). */
export const isTarballSpec = (spec: string): boolean => spec.startsWith('file:');

/** Reads the tarball of a `file:` spec. A relative path is refused: it has no base (04 §9.5). */
export async function readDeclaredTarball(spec: string): Promise<DeclaredTarball> {
  const path = spec.startsWith('file:/') ? tarballPath(spec, '/') : undefined;
  if (path === undefined) return { ok: false, reason: `${spec} is not an absolute path` };
  try {
    return { ok: true, integrity: await tarballIntegrity(path) };
  } catch (error) {
    return { ok: false, reason: `${spec} cannot be read: ${String(error)}` };
  }
}
