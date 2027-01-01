import { open, rename, rm } from 'node:fs/promises';

/**
 * Replaces the file at `path` as a whole: tmp + fsync + rename (03 §5.2). `mode` is that of the new
 * file, also when the old one had another; `mtime` its modification time, when not that of now.
 */
export async function replaceFile(
  path: string,
  text: string,
  mode?: number,
  mtime?: Date,
): Promise<void> {
  const tmp = `${path}.tmp`;
  // one a crash left behind would keep its mode
  await rm(tmp, { force: true });
  try {
    const file = await open(tmp, 'wx', mode);
    try {
      // the umask narrows the mode of `open`
      if (mode !== undefined) await file.chmod(mode);
      await file.writeFile(text);
      // before the rename, so the file is never there with another time
      if (mtime !== undefined) await file.utimes(mtime, mtime);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}
