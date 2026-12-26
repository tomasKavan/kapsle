import type { Clock } from '@kapsle/module-sdk';

import { kapsleVersion } from './kapsle-version.js';
import { parseDpkgStatus } from './parse-dpkg-status.js';
import { readText } from './read-text.js';
import type { HostResult, SystemHost } from './system-host.js';
import type { SystemInfo } from './system-info.js';

/** 17 §1: the dpkg status db grows with the number of installed packages. */
const DPKG_MAX_BYTES = 16 * 1024 * 1024;

/** The host facts of `info` (17 §3). `hardware` needs the link of §3.1, which is still open. */
export async function readInfo(host: SystemHost, clock: Clock): Promise<HostResult<SystemInfo>> {
  const [hostname, machineId, osRelease, status, stat] = await Promise.all([
    readText(host, clock, '/proc/sys/kernel/hostname'),
    readText(host, clock, '/etc/machine-id'),
    readText(host, clock, '/etc/os-release'),
    readText(host, clock, '/var/lib/dpkg/status', DPKG_MAX_BYTES),
    readText(host, clock, '/proc/stat'),
  ]);
  if (!hostname.ok) return hostname;
  if (!machineId.ok) return machineId;
  if (!osRelease.ok) return osRelease;
  if (!status.ok) return status;
  if (!stat.ok) return stat;

  const osVersion = prettyName(osRelease.value);
  if (osVersion === undefined) return malformed('/etc/os-release has no PRETTY_NAME');
  const bootTime = /^btime (\d+)$/m.exec(stat.value)?.[1];
  if (bootTime === undefined) return malformed('/proc/stat has no btime');
  const packages = parseDpkgStatus(status.value);
  if (!packages.ok) return packages;

  return {
    ok: true,
    value: {
      hostname: hostname.value.trim(),
      machineId: machineId.value.replace(/\n$/, ''),
      kapsleVersion,
      osVersion,
      packages: packages.value,
      bootTime: new Date(Number(bootTime) * 1000),
    },
  };
}

/** A value of os-release(5): bare, or in quotes, where double quotes allow `\` escapes. */
function prettyName(osRelease: string): string | undefined {
  const raw = /^PRETTY_NAME=(.*)$/m.exec(osRelease)?.[1]?.trim();
  if (raw === undefined) return undefined;
  if (/^'.*'$/.test(raw)) return raw.slice(1, -1);
  return /^".*"$/.test(raw) ? raw.slice(1, -1).replace(/\\([\\"$`])/g, '$1') : raw;
}

function malformed(detail: string): HostResult<never> {
  return { ok: false, kind: 'unreadable', detail };
}
