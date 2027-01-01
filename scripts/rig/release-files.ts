import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const SUMS = 'SHA256SUMS';

export type ReleaseFilesResult =
  | {
      readonly ok: true;
      /** The checksum of the build: the SHA-256 of the bytes of `SHA256SUMS`, in hex (basics/08 §3). */
      readonly checksum: string;
      /** The names `SHA256SUMS` lists. */
      readonly files: readonly string[];
    }
  /** One line for each problem; it names the file. */
  | { readonly ok: false; readonly problems: readonly string[] };

/**
 * Checks the release files in `dir` against its `SHA256SUMS`. Refused: a file that is changed,
 * missing or not listed; a `SHA256SUMS` that is missing, empty or malformed, or that names a path
 * instead of a file in `dir`.
 */
export async function checkReleaseFiles(dir: string): Promise<ReleaseFilesResult> {
  const entries = await readdir(dir, { withFileTypes: true });
  const present = new Set(entries.filter((entry) => entry.isFile()).map(({ name }) => name));
  if (!present.has(SUMS)) return { ok: false, problems: [`${SUMS} is missing`] };

  const bytes = await readFile(path.join(dir, SUMS));
  const { sums, problems } = parseSums(bytes.toString('utf8'));
  for (const [name, sum] of sums) {
    if (!present.has(name)) problems.push(`${name} is missing`);
    else if (sha256(await readFile(path.join(dir, name))) !== sum) {
      problems.push(`${name} does not match ${SUMS}`);
    }
  }
  for (const { name } of entries) {
    if (name !== SUMS && !sums.has(name)) problems.push(`${name} is not listed in ${SUMS}`);
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, checksum: sha256(bytes), files: [...sums.keys()] };
}

const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

interface Sums {
  /** File name → checksum. */
  readonly sums: ReadonlyMap<string, string>;
  readonly problems: string[];
}

/** Reads the format of `sha256sum`. */
function parseSums(text: string): Sums {
  const sums = new Map<string, string>();
  const problems: string[] = [];
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length === 0) problems.push(`${SUMS} is empty`);
  for (const line of lines) {
    const [, sum, name] = /^([0-9a-f]{64}) [ *]([^/\\]+)$/.exec(line) ?? [];
    if (sum === undefined || name === undefined) problems.push(`${SUMS}: wrong line '${line}'`);
    else if (sums.has(name)) problems.push(`${SUMS} lists ${name} twice`);
    else sums.set(name, sum);
  }
  return { sums, problems };
}
