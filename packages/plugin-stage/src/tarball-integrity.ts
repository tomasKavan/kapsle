import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

/** The `integrity` npm records for the tarball `file`: the sha512 of its bytes. */
export async function tarballIntegrity(file: string): Promise<string> {
  const digest = createHash('sha512')
    .update(await readFile(file))
    .digest('base64');
  return `sha512-${digest}`;
}
