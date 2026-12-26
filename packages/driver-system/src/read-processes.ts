import { millis, type Clock } from '@kapsle/module-sdk';

import { readText } from './read-text.js';
import type { HostResult, SystemHost } from './system-host.js';
import type { Process } from './system-process.js';

/** 17 §6: the CPU time of a process is read twice, this far apart. */
const CPU_SAMPLE = millis(500);

/** 17 §6: a clock tick is 1/100 s (Linux `USER_HZ`). */
const TICKS_PER_SECOND = 100;

/** Processes read at once, so that a busy host does not run out of file descriptors. */
const BATCH = 16;

interface Stat {
  readonly name: string;
  /** `utime + stime`. */
  readonly ticks: number;
  /** Tells a process from a later one with the same pid. */
  readonly starttime: number;
  /** On the clock of the driver, when the file was read. */
  readonly at: number;
}

/** The snapshot of `processes` (17 §6). Fails only when `/proc` cannot be listed. */
export async function readProcesses(
  host: SystemHost,
  clock: Clock,
  signal: AbortSignal,
): Promise<HostResult<readonly Process[]>> {
  const first = await each(host, async (pid) => [pid, await readStat(host, clock, pid)] as const);
  if (!first.ok) return first;
  const earlier = new Map(first.value);

  await clock.sleep(CPU_SAMPLE, signal);

  const second = await each(host, async (pid): Promise<Process | undefined> => {
    const [stat, status] = await Promise.all([
      readStat(host, clock, pid),
      readText(host, clock, `/proc/${String(pid)}/status`),
    ]);
    if (stat === undefined || !status.ok) return undefined;
    const rss = /^VmRSS:\s+(\d+) kB$/m.exec(status.value)?.[1];
    return {
      pid,
      name: stat.name,
      cpuPct: cpuPct(earlier.get(pid), stat),
      rssKb: Number(rss ?? 0),
    };
  });
  if (!second.ok) return second;
  return { ok: true, value: second.value.filter((entry) => entry !== undefined) };
}

/** `read` of every process there is now. */
async function each<T>(
  host: SystemHost,
  read: (pid: number) => Promise<T>,
): Promise<HostResult<readonly T[]>> {
  const names = await host.readDir('/proc');
  if (!names.ok) return names;
  const pids = names.value.filter((name) => /^\d+$/.test(name)).map(Number);
  const value: T[] = [];
  for (let next = 0; next < pids.length; next += BATCH) {
    value.push(...(await Promise.all(pids.slice(next, next + BATCH).map(read))));
  }
  return { ok: true, value };
}

/** `/proc/<pid>/stat` (proc(5)); `undefined` when it cannot be read. */
async function readStat(host: SystemHost, clock: Clock, pid: number): Promise<Stat | undefined> {
  const text = await readText(host, clock, `/proc/${String(pid)}/stat`);
  if (!text.ok) return undefined;
  // The name is in parentheses and may hold spaces and parentheses itself.
  const open = text.value.indexOf('(');
  const close = text.value.lastIndexOf(')');
  if (open < 0 || close < open) return undefined;
  // From field 3 on: `utime` is field 14, `stime` 15 and `starttime` 22.
  const fields = text.value.slice(close + 2).split(' ');
  const ticks = Number(fields[11]) + Number(fields[12]);
  const starttime = Number(fields[19]);
  if (!Number.isFinite(ticks) || !Number.isFinite(starttime)) return undefined;
  return { name: text.value.slice(open + 1, close), ticks, starttime, at: clock.now() };
}

/** CPU use between two reads; 0 for a process that was not there at the first one. */
function cpuPct(earlier: Stat | undefined, later: Stat): number {
  if (earlier?.starttime !== later.starttime || later.at <= earlier.at) return 0;
  const busyMs = ((later.ticks - earlier.ticks) * 1000) / TICKS_PER_SECOND;
  return (busyMs / (later.at - earlier.at)) * 100;
}
