import { open, readdir, readlink, rename, rm, stat, symlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { CalendarClock, Logger } from '@kapsle/module-sdk';
import { tryLock } from '@kapsle/plugin-stage';

import { checkGeneration } from './check-generation.js';

/** A `.building-*` older than this is left over (04 §9.2: a day). */
const BUILDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** What promotion at startup works on. */
export interface PromoteGenerationInput {
  /** Holds `plugins/`, the user root (04 §9.2). */
  readonly stateDir: string;
  /** Gets the reason of a refused generation. */
  readonly log: Logger;
  /** Tells the age of a `.building-*`. */
  readonly calendar: CalendarClock;
}

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** `undefined` when there is no such link. */
async function linkTarget(path: string): Promise<string | undefined> {
  try {
    return await readlink(path);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

/** Puts the renames made so far on disk, so a power cut cannot reorder them with later ones. */
async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Safe to run again after a power cut at any point: until the last rename, `next` stays. */
async function promoteNext(pluginsDir: string): Promise<void> {
  const current = await linkTarget(join(pluginsDir, 'current'));
  if (current !== undefined) {
    // a link cannot be overwritten in place, only renamed over
    const draft = join(pluginsDir, '.previous');
    await rm(draft, { force: true });
    await symlink(current, draft);
    await rename(draft, join(pluginsDir, 'previous'));
    await syncDirectory(pluginsDir);
  }
  await rename(join(pluginsDir, 'next'), join(pluginsDir, 'current'));
  await syncDirectory(pluginsDir);
}

/** Removes what no pointer targets; skipped while someone is staging (04 §9.3). */
async function cleanUp(pluginsDir: string, calendar: CalendarClock): Promise<void> {
  const lock = tryLock(pluginsDir);
  if (lock === undefined) return;
  try {
    const used = new Set<string>();
    for (const pointer of ['current', 'previous', 'next']) {
      const target = await linkTarget(join(pluginsDir, pointer));
      if (target !== undefined) used.add(basename(target));
    }
    for (const name of await readdir(pluginsDir)) {
      const path = join(pluginsDir, name);
      const unused =
        (name.startsWith('gen-') && !used.has(name)) ||
        (name.startsWith('.building-') &&
          calendar.now().getTime() - (await stat(path)).mtimeMs > BUILDING_MAX_AGE_MS);
      if (unused) await rm(path, { recursive: true, force: true });
    }
  } finally {
    lock.release();
  }
}

/**
 * Makes a staged `next` generation `current`, or refuses it, and then cleans up (04 §9.2).
 * Run at startup, before assembly. It never waits for the lock.
 */
export async function promoteGeneration(input: PromoteGenerationInput): Promise<void> {
  const { stateDir, log, calendar } = input;
  const pluginsDir = join(stateDir, 'plugins');
  try {
    await stat(pluginsDir);
  } catch (error) {
    if (isMissing(error)) return;
    throw error;
  }

  const next = join(pluginsDir, 'next');
  const staged = await linkTarget(next);
  if (staged !== undefined) {
    const check = await checkGeneration(next);
    if (check.ok) {
      await promoteNext(pluginsDir);
    } else {
      log.warn('staged generation refused', { generation: staged, reason: check.reason });
      await rm(next);
    }
  }
  await cleanUp(pluginsDir, calendar);
}
