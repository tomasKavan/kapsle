import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

const pluginsJson = z.object({ disabled: z.array(z.string()) });

/** What `plugins.json` says, or that it is broken and why (04 §9.2). */
export type PluginsJson =
  | { readonly ok: true; readonly disabled: readonly string[] }
  | { readonly ok: false; readonly reason: string };

/** Reads `<stateDir>/plugins/plugins.json`. A missing file disables nothing (04 §9.2). */
export async function readPluginsJson(stateDir: string): Promise<PluginsJson> {
  try {
    const text = await readFile(join(stateDir, 'plugins', 'plugins.json'), 'utf8');
    // a byte order mark is accepted, as in a `package.json`
    const { disabled } = pluginsJson.parse(JSON.parse(text.replace(/^\uFEFF/, '')));
    return { ok: true, disabled };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { ok: true, disabled: [] };
    }
    return { ok: false, reason: String(error) };
  }
}
