import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Tier 1 may not run the scripts, so these cases read them. What they do is shown by
// tests/e2e/packages/pkg03-debian-kapsle-unipi.test.ts.

/** The sources of the Debian package `kapsle-unipi`. */
const DEBIAN = fileURLToPath(new URL('../debian/', import.meta.url));
/** The scripts dpkg may run. */
const SCRIPTS = ['config', 'preinst', 'postinst', 'prerm', 'postrm'];

/** The lines of a script, trimmed, without comments and empty lines. */
async function linesOf(name: string): Promise<string[]> {
  const text = await readFile(join(DEBIAN, name), 'utf8');
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

/** The lines that run only for `configure`: in an `if` on `$1`, or in a `case` arm of its own. */
function configureLines(lines: readonly string[]): string[] {
  const found: string[] = [];
  let inside: 'if' | 'case' | undefined;
  let depth = 0;
  for (const line of lines) {
    if (inside === undefined) {
      if (/^if \[ "?\$1"? = "?configure"? \]/.test(line)) inside = 'if';
      else if (/^\(?configure\)/.test(line)) inside = 'case';
      else continue;
      depth = 0;
      found.push(line);
      if (inside === 'if' ? /\bfi$/.test(line) : /;;$/.test(line)) inside = undefined;
      continue;
    }
    if (inside === 'if') {
      if (/^if\b/.test(line) && !/\bfi$/.test(line)) depth += 1;
      // the other branch is not `configure`
      if (depth === 0 && /^(else|elif|fi)\b/.test(line)) inside = undefined;
      else if (/^fi\b/.test(line)) depth -= 1;
    } else {
      if (/^case\b/.test(line)) depth += 1;
      if (/^esac\b/.test(line)) depth -= 1;
      if (depth === 0 && /;;$/.test(line)) {
        found.push(line);
        inside = undefined;
      }
    }
    if (inside !== undefined) found.push(line);
  }
  return found;
}

describe('the scripts of the Debian package', () => {
  it('[basics/01 §3.3] no package script calls npm', async () => {
    const scripts = (await readdir(DEBIAN)).filter((name) => SCRIPTS.includes(name));
    expect(scripts).toEqual(expect.arrayContaining(['postinst', 'postrm']));

    const calls: string[] = [];
    for (const name of scripts) {
      for (const line of await linesOf(name)) {
        if (/\b(npm|npx)\b/.test(line)) calls.push(`${name}: ${line}`);
      }
    }
    expect(calls).toEqual([]);
  });

  it('[basics/01 §3.3.2] `postinst` triggers `os-configurator-force`, for `configure` only', async () => {
    const lines = await linesOf('postinst');
    const triggers = (all: readonly string[]): string[] =>
      all.filter((line) => /\bdpkg-trigger\b.*\bos-configurator-force\b/.test(line));

    expect(triggers(lines)).toHaveLength(1);
    expect(triggers(configureLines(lines))).toEqual(triggers(lines));
  });

  it('[14 §3] no script runs `os-configurator` itself, which may reboot the machine', async () => {
    // where a command stands; a directory of that name in a test is none
    const command =
      /(^|[;&|(]|\b(then|do|else|exec|if)\b)\s*(\S*\/)?(unipi-)?os-configurator(\s|$)/;
    const scripts = (await readdir(DEBIAN)).filter((name) => SCRIPTS.includes(name));

    const calls: string[] = [];
    for (const name of scripts) {
      for (const line of await linesOf(name)) {
        if (command.test(line)) calls.push(`${name}: ${line}`);
      }
    }
    expect(calls).toEqual([]);
  });

  it.each(['postinst', 'postrm'])(
    '[basics/01 §3.3.2] `%s` reloads systemd, stops the service, then restarts the socket',
    async (name) => {
      const lines = await linesOf(name);

      const reload = lines.findIndex((line) => /\bdaemon-reload\b/.test(line));
      const stop = lines.findIndex((line) => /\bstop\b.*\bowserver\.service\b/.test(line));
      const socket = lines.findIndex((line) => /\b(re)?start\b.*\bowserver\.socket\b/.test(line));

      expect(reload).toBeGreaterThanOrEqual(0);
      expect(stop).toBeGreaterThan(reload);
      expect(socket).toBeGreaterThan(stop);
    },
  );
});
