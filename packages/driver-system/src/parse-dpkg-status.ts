import type { HostResult } from './system-host.js';
import type { SystemInfo } from './system-info.js';

/** The states of a package whose files are not on the host (17 §3). */
const ABSENT = new Set(['not-installed', 'config-files', 'half-installed']);

/** The installed `unipi-*` packages of the dpkg status db. */
export function parseDpkgStatus(text: string): HostResult<SystemInfo['packages']> {
  const packages: { name: string; version: string }[] = [];
  for (const entry of text.split(/\n{2,}/)) {
    if (entry.trim() === '') continue;
    const name = /^Package: *(\S+)/m.exec(entry)?.[1];
    if (name === undefined) return malformed('an entry without `Package`');
    if (!name.startsWith('unipi-')) continue;
    const state = /^Status:.* (\S+) *$/m.exec(entry)?.[1];
    if (state === undefined) return malformed(`${name} without \`Status\``);
    if (ABSENT.has(state)) continue;
    const version = /^Version: *(\S+)/m.exec(entry)?.[1];
    if (version === undefined) return malformed(`${name} without \`Version\``);
    packages.push({ name, version });
  }
  return { ok: true, value: packages };
}

function malformed(detail: string): HostResult<never> {
  return { ok: false, kind: 'unreadable', detail: `dpkg status db: ${detail}` };
}
