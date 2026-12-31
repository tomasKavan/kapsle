import { readFile } from 'node:fs/promises';
import { z } from 'zod';

import { NpmError } from '../npm-error.js';
import type { FakeNpmPackage } from './fake-npm-package.js';
import { sha512, toFakePackage, type FakePackage } from './fake-package.js';

/** Not a real tar: only `FakeNpm` reads it. */
const tarball = z.object({
  format: z.literal('fake-npm-tarball'),
  name: z.string(),
  version: z.string(),
  files: z.record(z.string(), z.string()),
});

/** The bytes `readFakeTarball` reads. */
export function packFakeTarball(
  pkg: Pick<FakeNpmPackage, 'name' | 'version' | 'files'>,
): Uint8Array {
  const { name, version, files } = pkg;
  const content: z.input<typeof tarball> = { format: 'fake-npm-tarball', name, version, files };
  return new TextEncoder().encode(JSON.stringify(content));
}

/** The package in the tarball at `path`. */
export async function readFakeTarball(path: string): Promise<FakePackage> {
  try {
    const bytes = await readFile(path);
    const { name, version, files } = tarball.parse(JSON.parse(bytes.toString('utf8')));
    return toFakePackage({ name, version, files, integrity: sha512(bytes) });
  } catch (error) {
    if (error instanceof NpmError) throw error;
    throw new NpmError('npm-failed', `${path} is not a tarball of FakeNpm: ${String(error)}`);
  }
}
