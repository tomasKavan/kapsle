import type { AutogenSystem } from './autogen-system.js';

export interface AutogenFile {
  readonly path: string;
  readonly content: string;
}

/**
 * Step 6 of 14 §4. Every file is complete, with its owner and mode (basics/01 §3.5), before the
 * first one is renamed into place, so a failure up to there leaves all the older files.
 */
export async function writeAutogenFiles(
  system: AutogenSystem,
  files: readonly AutogenFile[],
): Promise<void> {
  const temp = (file: AutogenFile): string => `${file.path}.tmp`;
  try {
    for (const file of files) {
      await system.writeFile(temp(file), file.content);
      await system.setOwner(temp(file), 'root', 'kapsle');
      await system.setMode(temp(file), 0o640);
    }
    for (const file of files) await system.rename(temp(file), file.path);
  } catch (error) {
    // the first failure is the one to tell
    await Promise.allSettled(files.map((file) => system.remove(temp(file))));
    throw error;
  }
}
