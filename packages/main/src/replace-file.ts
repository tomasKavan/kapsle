/**
 * Replaces the file at `path` as a whole: tmp + fsync + rename (03 §5.2). `mode` is that of the new
 * file, also when the old one had another.
 */
export function replaceFile(path: string, text: string, mode?: number): Promise<void> {
  return Promise.reject(
    new Error(`NotImplemented: replaceFile ${path}, ${String(text.length)}, ${String(mode)}`),
  );
}
