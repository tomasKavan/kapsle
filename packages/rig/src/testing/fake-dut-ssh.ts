import { STOP_KAPSLE_COMMAND, UNIT_NOT_LOADED } from '../dut-commands.js';
import type { DutName } from '../dut-name.js';
import type { DutSsh, SshResult } from '../dut-ssh.js';
import type { Name } from '../name.js';
import type { DutEntry } from '../rig-file.js';
import { SHUTDOWN_COMMAND } from '../shutdown-command.js';
import { FakeControllerFiles, type FakeFolder } from './fake-controller-files.js';
import { FakeExtension, type FakeExtensionName } from './fake-extension.js';
import type { FakeHostIo } from './fake-host-io.js';
import { fakeMbpoll } from './fake-mbpoll.js';
import type { FakeRigCall } from './fake-rig-call.js';

/** How long a change takes, in ms on `setTimeout`; 0 is at once. */
export type FakeDelay = number | 'never';

interface FakeDut {
  up: boolean;
  shutdown: FakeDelay;
  boot: FakeDelay;
  timer?: NodeJS.Timeout;
  kapsle: 'absent' | 'running' | 'stopped';
  readonly line: string | undefined;
  readonly files: FakeControllerFiles;
}

interface Answer {
  readonly when: (dut: DutName, command: string) => boolean;
  readonly result: SshResult;
}

/** The relay that cuts a DUT when it is on (test-rig/01 §2.2). */
const CUT: Readonly<Record<DutName, Name>> = { 'MC.02': 'MC.01.RO.08', 'MC.03': 'MC.01.RO.07' };

/** The same for the extensions, which are all on MC.02. */
const EXTENSION_CUT: Readonly<Record<FakeExtensionName, Name>> = {
  'IE.02': 'MC.01.RO.06',
  'IE.03': 'IE.01.RO.01',
};

/** As in `rig.example.yaml`. */
const ENTRIES: Readonly<Record<DutName, Pick<DutEntry, 'sysfs' | 'line'>>> = {
  'MC.02': { sysfs: '/run/unipi-plc/by-sys', line: '/dev/ttyNS0' },
  'MC.03': { sysfs: '/run/unipi-plc/by-sys' },
};

const OK: SshResult = { ok: true, stdout: '' };

function failed(code: number, stderr: string): SshResult {
  return { ok: false, kind: 'failed', code, stdout: '', stderr };
}

/** Replaces a change that is still on its way. */
function turn(dut: FakeDut, up: boolean, delay: FakeDelay): void {
  clearTimeout(dut.timer);
  if (delay === 'never') return;
  if (delay === 0) {
    dut.up = up;
    return;
  }
  dut.timer = setTimeout(() => {
    dut.up = up;
  }, delay);
}

/**
 * Both DUTs and the extensions of MC.02, behind the cut relays of a `FakeHostIo`. A DUT goes down
 * after the shutdown command, and at once when its power is cut; its outputs are then 0. It starts
 * when its power comes back. It knows the commands of `dut-commands.ts`, `true` and the shutdown;
 * any other one fails. An input follows an output only through `FakeRigWires`.
 */
export class FakeDutSsh implements DutSsh {
  /** Every call in order. */
  readonly calls: FakeRigCall[];
  readonly #io: FakeHostIo;
  readonly #duts: Readonly<Record<DutName, FakeDut>>;
  readonly #extensions: Readonly<Record<FakeExtensionName, FakeExtension>> = {
    'IE.02': new FakeExtension('IE.02'),
    'IE.03': new FakeExtension('IE.03'),
  };
  readonly #answers: Answer[] = [];
  readonly #listeners: ((name: Name, value: boolean | number) => void)[] = [];
  #outputs: ReadonlyMap<Name, boolean | number>;

  /**
   * @param opts `calls`: a log to share with another fake, for the order between them; `duts`: where
   *   the files and the line are, by default as in `rig.example.yaml`
   */
  constructor(opts: {
    readonly io: FakeHostIo;
    readonly calls?: FakeRigCall[];
    readonly duts?: Readonly<Record<DutName, Pick<DutEntry, 'sysfs' | 'line'>>>;
  }) {
    const { io, calls = [], duts = ENTRIES } = opts;
    this.calls = calls;
    this.#io = io;
    const on = io.relaysOn;
    const make = (name: DutName): FakeDut => ({
      up: !on.includes(CUT[name]),
      shutdown: 0,
      boot: 0,
      kapsle: 'absent',
      line: duts[name].line,
      files: new FakeControllerFiles(name, duts[name].sysfs),
    });
    this.#duts = { 'MC.02': make('MC.02'), 'MC.03': make('MC.03') };
    this.#outputs = this.#readOutputs();
    io.onRelay((relay, isOn) => {
      for (const name of ['MC.02', 'MC.03'] as const) {
        if (relay === CUT[name]) this.#power(this.#duts[name], !isOn);
      }
      for (const name of ['IE.02', 'IE.03'] as const) {
        if (relay === EXTENSION_CUT[name]) this.#extensions[name].restart();
      }
      this.#report();
    });
  }

  /** Answers over SSH now. */
  isUp(dut: DutName): boolean {
    return this.#duts[dut].up;
  }

  /** From the shutdown command until the DUT is down. */
  setShutdown(dut: DutName, delay: FakeDelay): void {
    this.#duts[dut].shutdown = delay;
  }

  /** From power on until the DUT answers. */
  setBoot(dut: DutName, delay: FakeDelay): void {
    this.#duts[dut].boot = delay;
  }

  /** From now on the DUT does not answer and keeps its outputs, until its power is cut and returns. */
  silence(dut: DutName): void {
    turn(this.#duts[dut], false, 0);
  }

  /** Installs the service `kapsle`, running. It starts again with the DUT. */
  installKapsle(dut: DutName): void {
    this.#duts[dut].kapsle = 'running';
  }

  /** The service `kapsle` is installed and not stopped. */
  kapsleRuns(dut: DutName): boolean {
    return this.#duts[dut].kapsle === 'running';
  }

  /** How the folder of a digital channel of a controller is written; `padded` at the start. */
  setFolder(name: Name, folder: FakeFolder): void {
    if (!Object.values(this.#duts).some(({ files }) => files.setFolder(name, folder))) {
      throw new Error(`no DUT has a digital channel ${name}`);
    }
  }

  /** What an output of a DUT or an extension does: closed, or volts. */
  output(name: Name): boolean | number {
    const value = this.#outputs.get(name);
    if (value === undefined) throw new Error(`no DUT has an output ${name}`);
    return value;
  }

  /** The outputs of both DUTs and the extensions that are on, or not at 0 V. */
  get outputsOn(): readonly Name[] {
    return [...this.#outputs]
      .filter(([, value]) => value !== false && value !== 0)
      .map(([name]) => name);
  }

  /** Called when an output changes. */
  onOutput(listener: (name: Name, value: boolean | number) => void): void {
    this.#listeners.push(listener);
  }

  /** Puts a signal, or volts, on an input of a DUT or an extension. */
  setInput(name: Name, value: boolean | number): void {
    if (!this.#parts().some((part) => part.setInput(name, value))) {
      throw new Error(`no DUT has an input ${name}`);
    }
  }

  /**
   * The result of every command that `when` matches, while the DUT is up. The command then does
   * nothing, a shutdown neither. The last match counts.
   */
  answer(when: (dut: DutName, command: string) => boolean, result: SshResult): void {
    this.#answers.push({ when, result });
  }

  run(dut: DutName, command: string): Promise<SshResult> {
    this.calls.push({ op: 'ssh', dut, command });
    if (!this.#duts[dut].up) {
      const message = `${dut} does not answer`;
      return Promise.resolve({ ok: false, kind: 'unreachable', message });
    }
    const scripted = this.#answers.findLast(({ when }) => when(dut, command));
    if (scripted !== undefined) return Promise.resolve(scripted.result);
    const result = this.#execute(dut, command);
    this.#report();
    return Promise.resolve(result);
  }

  #execute(name: DutName, command: string): SshResult {
    const dut = this.#duts[name];
    if (command === 'true') return OK;
    if (command === SHUTDOWN_COMMAND) {
      turn(dut, false, dut.shutdown);
      return OK;
    }
    if (command === STOP_KAPSLE_COMMAND) {
      if (dut.kapsle === 'absent') {
        return failed(UNIT_NOT_LOADED, 'Unit kapsle.service not loaded.');
      }
      dut.kapsle = 'stopped';
      return OK;
    }
    const fileResult = runFileCommand(dut.files, command);
    if (fileResult !== undefined) return fileResult;

    const [program, ...args] = command.split(' ').map((word) => word.replaceAll("'", ''));
    // Only MC.02 has it (`setup-dut.sh`).
    if (program === 'mbpoll' && name === 'MC.02') {
      return fakeMbpoll(args, dut.line, (unit) => this.#extension(unit));
    }
    return failed(127, `${command}: not found`);
  }

  /** The extension with this unit, when it has power. The number of its name is the unit. */
  #extension(unit: number): FakeExtension | undefined {
    const name = (['IE.02', 'IE.03'] as const).find((each) => Number(each.slice(-2)) === unit);
    if (name === undefined || this.#io.relaysOn.includes(EXTENSION_CUT[name])) return undefined;
    return this.#extensions[name];
  }

  #power(dut: FakeDut, on: boolean): void {
    turn(dut, on, on ? dut.boot : 0);
    dut.files.restart();
    if (on && dut.kapsle === 'stopped') dut.kapsle = 'running';
  }

  #parts(): readonly (FakeControllerFiles | FakeExtension)[] {
    return [
      ...Object.values(this.#duts).map(({ files }) => files),
      ...Object.values(this.#extensions),
    ];
  }

  #readOutputs(): ReadonlyMap<Name, boolean | number> {
    return new Map(this.#parts().flatMap((part) => [...part.outputs()]));
  }

  /** Tells the listeners what changed. */
  #report(): void {
    const before = this.#outputs;
    this.#outputs = this.#readOutputs();
    for (const [name, value] of this.#outputs) {
      if (before.get(name) === value) continue;
      for (const listener of this.#listeners) listener(name, value);
    }
  }
}

/** `undefined` when it is not one of the file commands of `dut-commands.ts`. */
function runFileCommand(files: FakeControllerFiles, command: string): SshResult | undefined {
  const [, exists, read, value = '', written] =
    /^(?:test -e '([^']+)'|cat '([^']+)'|echo (\S+) > '([^']+)')$/.exec(command) ?? [];
  if (exists !== undefined) return files.exists(exists) ? OK : failed(1, '');
  if (read !== undefined) {
    const text = files.read(read);
    if (text === undefined) return failed(1, `cat: ${read}: cannot be read`);
    return { ok: true, stdout: `${text}\n` };
  }
  if (written !== undefined) {
    return files.write(written, value) ? OK : failed(1, `${written}: cannot be written`);
  }
  return undefined;
}
