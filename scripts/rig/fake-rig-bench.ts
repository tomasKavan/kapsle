import type { DutName, DutSsh, SelfCheck, SshResult } from '@kapsle/rig';

import {
  CONFIG_CHECK_COMMAND,
  CURSOR_COMMAND,
  DEBIAN_VERSION_COMMAND,
  HOST_NAME_COMMAND,
  IP_ADDRESSES_COMMAND,
  journalCommand,
  MAC_ADDRESSES_COMMAND,
  NODE_VERSION_COMMAND,
  PACKAGES_COMMAND,
  REMOVE_FILES_COMMAND,
  SERIAL_NUMBER_COMMAND,
} from './dut-commands.ts';
import type { OpenedRig, RigJobDeps } from './rig-job.ts';
import type { FileAttempt, Hidden } from './rig-results.ts';
import type { RigTests } from './rig-tests.ts';

export type RigBenchCall =
  | { readonly op: 'openRig' | 'reset' | 'selfCheck' }
  | { readonly op: 'use'; readonly dut: DutName }
  | { readonly op: 'ssh'; readonly dut: DutName; readonly command: string }
  | { readonly op: 'tests'; readonly dut: DutName; readonly file: string };

/** One DUT. A test sets the fields before the run. */
export interface FakeBenchDut {
  /** Package → version, as dpkg knows them. A green `rig01` installs both. */
  readonly packages: Map<string, string>;
  /** Lines of the journal of `kapsle`, the oldest first. They outlive a purge. */
  readonly journal: string[];
  /** The issues `kapsle config check` prints; with one it ends with 1. */
  readonly configIssues: string[];
  /** No answer over SSH, also while it is in use. */
  silent: boolean;
  readonly host: string;
  hostName: string;
  ipAddresses: string[];
  macAddresses: string[];
  /** `undefined`: the file is missing. */
  serialNumber: string | undefined;
}

/** What a file does when it runs: a result, or an error of the vitest run itself. */
export type FakeAttempt = FileAttempt | Error;

interface Answer {
  readonly when: (dut: DutName, command: string) => boolean;
  readonly result: SshResult;
}

const VERSION = '0.1.0';
const PACKAGES = ['kapsle', 'kapsle-unipi'];
const DUTS: readonly DutName[] = ['MC.02', 'MC.03'];

const ok = (stdout = ''): SshResult => ({ ok: true, stdout });
const failed = (code: number, stderr: string, stdout = ''): SshResult => ({
  ok: false,
  kind: 'failed',
  code,
  stdout,
  stderr,
});

/** The addresses are those of `rig.example.yaml`, from a range for documentation. */
const makeDut = (number: 2 | 3): FakeBenchDut => ({
  packages: new Map(),
  journal: [],
  configIssues: [],
  silent: false,
  host: `192.0.2.${String(number)}`,
  hostName: `dut-${String(number)}`,
  ipAddresses: [`192.0.2.${String(number)}`],
  macAddresses: [`02:00:00:00:00:0${String(number)}`],
  serialNumber: `100000000${String(number)}`,
});

/**
 * For tests: the rig, both DUTs over SSH and the vitest run behind one log, for the order between
 * them. Only the DUT in use answers over SSH. Every file is green and the self-check passes, until
 * a test says otherwise. It knows the commands of `dut-commands.ts` and any `apt-get purge -y`; any
 * other command fails.
 */
export class FakeRigBench {
  readonly calls: RigBenchCall[] = [];
  readonly duts: Readonly<Record<DutName, FakeBenchDut>> = {
    'MC.02': makeDut(2),
    'MC.03': makeDut(3),
  };
  /** Problems of `rig.yaml`; with one, the rig does not open. */
  readonly rigFileProblems: string[] = [];
  /** An `Error`: the self-check rejects. */
  selfCheck: SelfCheck | Error = { ok: true };
  host: Hidden = {
    addresses: ['192.0.2.1', '02:00:00:00:00:01'],
    hostNames: ['fake-rig-host'],
    serialNumbers: ['1000000001'],
    unread: [],
  };
  readonly #resetErrors = new Map<number, Error>();
  readonly #useErrors = new Map<DutName, Error>();
  readonly #attempts = new Map<string, FakeAttempt[]>();
  readonly #answers: Answer[] = [];
  #resets = 0;
  #used: DutName | undefined;

  /** Pass it to `runRigJob`. */
  readonly deps: RigJobDeps = {
    openRig: () => Promise.resolve(this.#open()),
    tests: this.#tests(),
    readHost: () => Promise.resolve(this.host),
  };

  /** @param nth 1 is the reset at the start of the job */
  failReset(nth: number, error: Error): void {
    this.#resetErrors.set(nth, error);
  }

  /** `use()` of this DUT rejects, and the DUT then does not answer. */
  failUse(dut: DutName, error: Error): void {
    this.#useErrors.set(dut, error);
  }

  /** The attempts of a file in order; after the last one it is green. */
  setAttempts(dut: DutName, file: string, ...attempts: readonly FakeAttempt[]): void {
    this.#attempts.set(`${dut} ${file}`, [...attempts]);
  }

  /** The result of every command `when` matches, which then does nothing. The last match counts. */
  answer(when: Answer['when'], result: SshResult): void {
    this.#answers.push({ when, result });
  }

  #open(): OpenedRig {
    this.calls.push({ op: 'openRig' });
    if (this.rigFileProblems.length > 0) return { ok: false, problems: [...this.rigFileProblems] };
    const ssh: DutSsh = { run: (dut, command) => Promise.resolve(this.#ssh(dut, command)) };
    return {
      ok: true,
      ssh,
      duts: this.duts,
      rig: {
        reset: () => {
          this.calls.push({ op: 'reset' });
          this.#resets++;
          const error = this.#resetErrors.get(this.#resets);
          return error === undefined ? Promise.resolve() : Promise.reject(error);
        },
        selfCheck: () => {
          this.calls.push({ op: 'selfCheck' });
          // as the real one: the DUT that was checked last is in use
          this.#used = DUTS.at(-1);
          const result = this.selfCheck;
          return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
        },
        use: (dut) => {
          this.calls.push({ op: 'use', dut });
          const error = this.#useErrors.get(dut);
          this.#used = error === undefined ? dut : undefined;
          return error === undefined ? Promise.resolve() : Promise.reject(error);
        },
      },
    };
  }

  #tests(): RigTests {
    return {
      run: (dut, file) => {
        this.calls.push({ op: 'tests', dut, file });
        const attempt = this.#attempts.get(`${dut} ${file}`)?.shift() ?? { green: true };
        if (attempt instanceof Error) return Promise.reject(attempt);
        if (attempt.green && file.startsWith('rig01')) this.#install(dut);
        return Promise.resolve(attempt);
      },
    };
  }

  #install(dut: DutName): void {
    for (const name of PACKAGES) this.duts[dut].packages.set(name, VERSION);
    this.duts[dut].journal.push('Started kapsle.service');
  }

  #ssh(name: DutName, command: string): SshResult {
    this.calls.push({ op: 'ssh', dut: name, command });
    const dut = this.duts[name];
    if (this.#used !== name || dut.silent) {
      return { ok: false, kind: 'unreachable', message: `${name} does not answer` };
    }
    const scripted = this.#answers.findLast(({ when }) => when(name, command));
    return scripted?.result ?? execute(dut, command);
  }
}

function execute(dut: FakeBenchDut, command: string): SshResult {
  const purged = /^apt-get purge -y (.+)$/.exec(command)?.[1]?.split(' ');
  if (purged !== undefined) return purge(dut, purged);
  const journal = journalOf(dut, command);
  if (journal !== undefined) return journal;

  switch (command) {
    case REMOVE_FILES_COMMAND:
      return ok();
    case PACKAGES_COMMAND: {
      const lines = [...dut.packages].map(([name, version]) => `${name} installed ${version}\n`);
      const unknown = PACKAGES.filter((name) => !dut.packages.has(name));
      if (unknown.length === 0) return ok(lines.join(''));
      const errors = unknown.map((name) => `dpkg-query: no packages found matching ${name}\n`);
      return failed(1, errors.join(''), lines.join(''));
    }
    case CONFIG_CHECK_COMMAND:
      if (!dut.packages.has('kapsle')) return failed(127, 'bash: kapsle: command not found\n');
      if (dut.configIssues.length === 0) return ok();
      return failed(1, '', dut.configIssues.map((issue) => `${issue}\n`).join(''));
    case NODE_VERSION_COMMAND:
      return ok('v24.0.0\n');
    case DEBIAN_VERSION_COMMAND:
      return ok('13.1\n');
    case HOST_NAME_COMMAND:
      return ok(`${dut.hostName}\n`);
    case IP_ADDRESSES_COMMAND:
      return ok(`${dut.ipAddresses.join(' ')} \n`);
    case MAC_ADDRESSES_COMMAND:
      return ok(['00:00:00:00:00:00', ...dut.macAddresses].map((mac) => `${mac}\n`).join(''));
    case SERIAL_NUMBER_COMMAND:
      if (dut.serialNumber === undefined) return failed(1, 'cat: No such file or directory\n');
      return ok(`${dut.serialNumber}\n`);
    default:
      return failed(127, `${command}: not found\n`);
  }
}

/** As apt: one unknown package, and it removes none. */
function purge(dut: FakeBenchDut, names: readonly string[]): SshResult {
  const unknown = names.find((name) => !dut.packages.has(name));
  if (unknown !== undefined) return failed(100, `E: Unable to locate package ${unknown}\n`);
  for (const name of names) dut.packages.delete(name);
  return ok();
}

/** A cursor is the number of lines before it. `undefined`: not a command of the journal. */
function journalOf({ journal }: FakeBenchDut, command: string): SshResult | undefined {
  if (command === CURSOR_COMMAND) {
    const newest = journal.at(-1) ?? 'a line of another service';
    return ok(`${newest}\n-- cursor: s=${String(journal.length)}\n`);
  }
  const after = /--after-cursor='s=(\d+)'$/.exec(command)?.[1];
  if (command !== journalCommand(after === undefined ? undefined : `s=${after}`)) return undefined;
  const lines = journal.slice(Number(after ?? 0));
  return ok(lines.length === 0 ? '-- No entries --\n' : lines.map((line) => `${line}\n`).join(''));
}
