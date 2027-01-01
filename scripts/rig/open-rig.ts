import { readFile } from 'node:fs/promises';

// A value import: it needs `packages/rig/dist`, which the archive has and a checkout has not. So no
// module with a test imports this file.
import { createDutSsh, createHostIo, createRig, parseRigFile } from '@kapsle/rig';

import type { OpenedRig } from './rig-job.ts';

/** The real rig of a `rig.yaml`, on this host. */
export async function openRig(path: string): Promise<OpenedRig> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    return { ok: false, problems: [`${path} cannot be read: ${String(error)}`] };
  }
  const parsed = parseRigFile(text);
  if (!parsed.ok) return parsed;
  const { duts } = parsed.value;
  const ssh = createDutSsh(duts);
  return { ok: true, rig: createRig(parsed.value, { io: createHostIo(), ssh }), ssh, duts };
}
