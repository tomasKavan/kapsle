import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

/** The sources of the Debian package `kapsle`. */
const DEBIAN = fileURLToPath(new URL('../debian/', import.meta.url));
/** The scripts dpkg may run. */
const SCRIPTS = ['config', 'preinst', 'postinst', 'prerm', 'postrm'];

it('[basics/01 §3.3] no package script calls npm', async () => {
  const scripts = (await readdir(DEBIAN)).filter((name) => SCRIPTS.includes(name));
  // it creates the user (§3.5), so there is at least this one to read
  expect(scripts).toContain('postinst');

  const calls: string[] = [];
  for (const name of scripts) {
    const lines = (await readFile(join(DEBIAN, name), 'utf8')).split('\n');
    for (const line of lines) {
      if (!/^\s*#/.test(line) && /\b(npm|npx)\b/.test(line)) calls.push(`${name}: ${line}`);
    }
  }
  expect(calls).toEqual([]);
});
