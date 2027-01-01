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
export function checkReleaseFiles(dir: string): Promise<ReleaseFilesResult> {
  return Promise.reject(new Error(`NotImplemented: checkReleaseFiles(${dir})`));
}
