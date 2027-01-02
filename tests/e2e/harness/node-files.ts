/** Where a running node of a browser test keeps its files, seen from outside (basics/01 §3.2). */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

const nodeConfig = z.looseObject({
  apis: z.looseObject({ ws: z.looseObject({ listen: z.looseObject({ port: z.number() }) }) }),
});

/** The directory that holds all of the node; found by the port in its configuration. */
export async function nodeFiles(port: number): Promise<string> {
  for (const name of await readdir('/tmp')) {
    if (!name.startsWith('kapsle-e2e-')) continue;
    const dir = path.join('/tmp', name);
    const config = nodeConfig.safeParse(await readJson(path.join(dir, 'home/config/config.yaml')));
    if (config.success && config.data.apis.ws.listen.port === port) return dir;
  }
  throw new Error(`no node has the port ${String(port)}`);
}

/** `undefined` when another test has no such file, has removed it, or it is not JSON. */
async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return undefined;
  }
}
