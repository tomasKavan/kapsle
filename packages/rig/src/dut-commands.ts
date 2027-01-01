/**
 * Every command the self-check runs on a DUT (test-rig/02 §3). `FakeDutSsh` understands these and
 * no others, so a new one is added in both places.
 */

/** Ends with `UNIT_NOT_LOADED` when the service is not installed. */
export const STOP_KAPSLE_COMMAND = 'systemctl stop kapsle.service';

/** The exit code of `systemctl stop` for a unit that does not exist (systemctl(1), "Exit status"). */
export const UNIT_NOT_LOADED = 5;

/** Fails when there is no such file. */
export function fileExistsCommand(path: string): string {
  return `test -e ${quoted(path)}`;
}

export function readFileCommand(path: string): string {
  return `cat ${quoted(path)}`;
}

export function writeFileCommand(path: string, value: number): string {
  return `echo ${String(value)} > ${quoted(path)}`;
}

/** What `mbpoll` reads or writes: its option `-t`. */
export type MbpollType = 'coil' | 'holding' | 'holding-float';

/** One coil, one register, or the two registers of a float. */
export interface MbpollTarget {
  /** The serial device of the extensions. */
  readonly line: string;
  readonly unit: number;
  readonly type: MbpollType;
  /** Starts at 0. */
  readonly address: number;
}

const TYPE_OPTION: Readonly<Record<MbpollType, string>> = {
  coil: '0',
  holding: '4',
  'holding-float': '4:float',
};

/** @param value to write; without it, the target is read once */
export function mbpollCommand(target: MbpollTarget, value?: number): string {
  const { line, unit, type, address } = target;
  // 19200 8E1: test-rig/01 §2.4. `-0`: addresses start at 0; `-1`: once.
  const options = `-m rtu -b 19200 -P even -a ${String(unit)} -0 -1 -t ${TYPE_OPTION[type]} -r ${String(address)}`;
  const written = value === undefined ? '' : ` ${String(value)}`;
  return `mbpoll ${options} ${quoted(line)}${written}`;
}

/** One word for the shell. */
function quoted(text: string): string {
  return `'${text.replaceAll("'", String.raw`'\''`)}'`;
}
