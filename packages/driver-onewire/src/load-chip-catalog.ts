import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { loadChipDefinition, type ChipDefinition } from '@kapsle/hw-definitions';
import type { InstanceContext } from '@kapsle/module-sdk';
import { z } from 'zod';

/** Chip definitions by family code. */
export type ChipCatalog = ReadonlyMap<string, ChipDefinition>;

const missing = z.object({ code: z.literal('ENOENT') });

/** The ids of the files under `hw_definitions/custom/onewire/` (16 §4). */
async function customIds(configDir: string): Promise<readonly string[]> {
  try {
    const files = await readdir(join(configDir, 'hw_definitions', 'custom', 'onewire'), {
      recursive: true,
    });
    return files
      .filter((file) => file.endsWith('.yaml'))
      .sort()
      .map((file) => `custom/onewire/${file.slice(0, -'.yaml'.length)}`);
  } catch (error) {
    if (missing.safeParse(error).success) return [];
    throw error;
  }
}

/**
 * Every chip of 16 §4, one per family code.
 *
 * @throws (rejects) on a chip with a load issue, or when a family code has no single winner
 */
export async function loadChipCatalog(
  ctx: Pick<InstanceContext, 'plugins' | 'configDir' | 'log'>,
): Promise<ChipCatalog> {
  const { plugins, configDir, log } = ctx;
  const deps = { plugins, configDir, readFile: (path: string) => readFile(path, 'utf8') };
  const shipped = plugins.list('hw-definition').filter((id) => id.startsWith('onewire/'));
  const families = new Map<string, { custom: ChipDefinition[]; shipped: ChipDefinition[] }>();

  for (const id of [...shipped, ...(await customIds(configDir))]) {
    const custom = id.startsWith('custom/');
    const loaded = await loadChipDefinition(id, deps);
    if (!loaded.ok) {
      // The file was just listed, so `hw.not-found` means that its path gives no valid id.
      const badId = loaded.issues.some((i) => i.code === 'rule' && i.rule === 'hw.not-found');
      if (custom && badId) {
        log.warn('a chip file is skipped: its path gives no valid id', { id });
        continue;
      }
      const why = loaded.issues
        .map(({ path, message }) => {
          const text = typeof message === 'string' ? message : message.en;
          return `${path.join('.')}: ${text ?? ''}`;
        })
        .join('; ');
      throw new Error(`chip definition ${id} cannot be loaded: ${why}`);
    }
    const chip = loaded.value;
    const code = chip.identifies.familyCode;
    const family = families.get(code) ?? { custom: [], shipped: [] };
    families.set(code, family);
    (custom ? family.custom : family.shipped).push(chip);
  }

  const catalog = new Map<string, ChipDefinition>();
  for (const [familyCode, family] of families) {
    const winners = family.custom.length > 0 ? family.custom : family.shipped;
    const [chip, other] = winners;
    if (chip === undefined) continue;
    if (other !== undefined) {
      const ids = winners.map((each) => each.id).join(', ');
      throw new Error(`family code ${familyCode} has more than one chip definition: ${ids}`);
    }
    if (family.custom.length > 0 && family.shipped.length > 0) {
      const replaces = family.shipped.map((each) => each.id);
      log.info('a custom chip replaces shipped ones', { familyCode, chip: chip.id, replaces });
    }
    catalog.set(familyCode, chip);
  }
  return catalog;
}
