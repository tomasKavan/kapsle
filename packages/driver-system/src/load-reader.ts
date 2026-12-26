import type { Clock } from '@kapsle/module-sdk';

import { readText } from './read-text.js';
import type { FsStats, HostResult, SystemHost } from './system-host.js';
import type { SystemLoad } from './system-load.js';
import { withinReadBound } from './within-read-bound.js';

/** 17 §4: with this many `statfs` calls hanging, no further mount is asked. */
const MAX_HANGING = 2;

type Mount = Pick<SystemLoad['storage'][number], 'mount' | 'device' | 'fsType'>;

/** Reads `load` (17 §4), and remembers from scan to scan which `statfs` calls have not returned. */
export class LoadReader {
  readonly #host: SystemHost;
  readonly #clock: Clock;
  readonly #pending = new Set<string>();

  constructor(host: SystemHost, clock: Clock) {
    this.#host = host;
    this.#clock = clock;
  }

  async read(): Promise<HostResult<SystemLoad>> {
    const [loadavg, meminfo, mounts] = await Promise.all([
      readText(this.#host, this.#clock, '/proc/loadavg'),
      readText(this.#host, this.#clock, '/proc/meminfo'),
      readText(this.#host, this.#clock, '/proc/mounts'),
    ]);
    if (!loadavg.ok) return loadavg;
    if (!meminfo.ok) return meminfo;
    if (!mounts.ok) return mounts;

    const cpu = parseLoadavg(loadavg.value);
    if (cpu === undefined) return malformed('/proc/loadavg');
    const ram = parseMeminfo(meminfo.value);
    if (ram === undefined) return malformed('/proc/meminfo');
    const table = parseMounts(mounts.value);
    if (table === undefined) return malformed('/proc/mounts');

    return { ok: true, value: { cpu, ram, storage: await this.#storage(table) } };
  }

  /** One mount after another: a hanging call keeps a thread of the pool all file reads share. */
  async #storage(table: readonly Mount[]): Promise<SystemLoad['storage']> {
    const storage: SystemLoad['storage'][number][] = [];
    for (const entry of table) {
      if (this.#pending.size >= MAX_HANGING) break;
      if (this.#pending.has(entry.mount)) continue;
      const stats = await this.#statfs(entry.mount);
      if (stats.ok) storage.push({ ...entry, ...sizes(stats.value) });
    }
    return storage;
  }

  #statfs(mount: string): Promise<HostResult<FsStats>> {
    this.#pending.add(mount);
    const call = this.#host.statfs(mount);
    const returned = (): void => {
      this.#pending.delete(mount);
    };
    void call.then(returned, returned);
    return withinReadBound(this.#clock, call);
  }
}

/** As `df` counts, in kB rounded down. */
function sizes({
  bsize,
  blocks,
  bfree,
  bavail,
}: FsStats): Pick<SystemLoad['storage'][number], 'totalKb' | 'usedKb' | 'freeKb'> {
  const kb = (count: number): number => Math.floor((count * bsize) / 1024);
  return { totalKb: kb(blocks), freeKb: kb(bavail), usedKb: kb(blocks - bfree) };
}

function parseLoadavg(text: string): SystemLoad['cpu'] | undefined {
  const match = /^(\d+(?:\.\d+)?) (\d+(?:\.\d+)?) (\d+(?:\.\d+)?) /.exec(text);
  if (match === null) return undefined;
  return { load1: Number(match[1]), load5: Number(match[2]), load15: Number(match[3]) };
}

function parseMeminfo(text: string): SystemLoad['ram'] | undefined {
  const total = /^MemTotal: +(\d+) kB$/m.exec(text)?.[1];
  const free = /^MemAvailable: +(\d+) kB$/m.exec(text)?.[1];
  if (total === undefined || free === undefined) return undefined;
  const [totalKb, freeKb] = [Number(total), Number(free)];
  return freeKb > totalKb ? undefined : { totalKb, freeKb, usedKb: totalKb - freeKb };
}

function parseMounts(text: string): readonly Mount[] | undefined {
  const table: Mount[] = [];
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const [device, mount, fsType] = line.split(' ');
    if (device === undefined || mount === undefined || fsType === undefined) return undefined;
    table.push({ mount: unescapeOctal(mount), device: unescapeOctal(device), fsType });
  }
  return table;
}

/** `/proc/mounts` writes a space, tab, newline and backslash as `\ooo`. */
function unescapeOctal(field: string): string {
  return field.replace(/\\([0-7]{3})/g, (_, code: string) =>
    String.fromCharCode(Number.parseInt(code, 8)),
  );
}

function malformed(path: string): HostResult<never> {
  return { ok: false, kind: 'unreadable', detail: `${path} is malformed` };
}
