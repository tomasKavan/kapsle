import { readdir, readFile } from 'node:fs/promises';

import { parse } from 'yaml';
import { z } from 'zod';

const CATALOG = new URL('../definitions/modbus/unipi/', import.meta.url);

/** The part of a definition (38 §3.1) that names its board. */
const Header = z.object({
  identifies: z.object({ boardCodes: z.array(z.string()).optional() }).optional(),
});

/** Board code to the id of the shipped definition that has it. */
export async function readBoardDefinitions(): Promise<ReadonlyMap<string, string>> {
  const definitions = new Map<string, string>();
  for (const file of await readdir(CATALOG)) {
    if (!file.endsWith('.yaml')) continue;
    const header = Header.parse(parse(await readFile(new URL(file, CATALOG), 'utf8')));
    for (const code of header.identifies?.boardCodes ?? []) {
      definitions.set(code, `modbus/unipi/${file.slice(0, -'.yaml'.length)}`);
    }
  }
  return definitions;
}
