import { controllerCommands, controllerFolders, controllerValueFile } from './controller-files.js';
import { fileExistsCommand } from './dut-commands.js';
import type { DutName } from './dut-name.js';
import type { DutSsh, SshResult } from './dut-ssh.js';
import type { EndCommands } from './end-commands.js';
import { extensionCommands } from './extension-registers.js';
import { nameParts } from './name-parts.js';
import type { Name } from './name.js';
import { oneLine } from './one-line.js';
import type { Fault, Outcome } from './outcome.js';
import type { DutEntry } from './rig-file.js';
import { SSH_DEADLINE_MS } from './ssh-deadline.js';

/** `test` ends with it when the file is not there; a higher code is an error of `test` (POSIX). */
const NO_SUCH_FILE = 1;

/**
 * Moves the ends on the side of one DUT over SSH, without `kapsle` (test-rig/02 §3). A value is 0
 * or 1, or volts. Made anew after each `use()`, since a start of the DUT resets the modes.
 */
export class DutEnds {
  readonly #ssh: DutSsh;
  readonly #dut: DutName;
  readonly #entry: DutEntry;
  /** The ends that were found and have their mode. */
  readonly #ready = new Map<Name, EndCommands>();

  constructor(ssh: DutSsh, dut: DutName, entry: DutEntry) {
    this.#ssh = ssh;
    this.#dut = dut;
    this.#entry = entry;
  }

  async read(end: Name): Promise<Outcome<number>> {
    const commands = await this.#prepare(end);
    if (!commands.ok) return commands;
    const answer = await this.#run(end, commands.value.read);
    if (!answer.ok) return answer;
    const value = commands.value.parse(answer.value);
    return value === undefined ? broken(`${end} gives no value`) : { ok: true, value };
  }

  async write(end: Name, value: number): Promise<Outcome<unknown>> {
    const commands = await this.#prepare(end);
    return commands.ok ? this.#run(end, commands.value.write(value)) : commands;
  }

  async #prepare(end: Name): Promise<Outcome<EndCommands>> {
    const ready = this.#ready.get(end);
    if (ready !== undefined) return { ok: true, value: ready };

    const isOfController = nameParts(end).component === this.#dut;
    const found = isOfController ? await this.#findFiles(end) : this.#findRegisters(end);
    if (!found.ok) return found;
    if (found.value.setMode !== undefined) {
      const set = await this.#run(end, found.value.setMode);
      if (!set.ok) return set;
    }
    this.#ready.set(end, found.value);
    return found;
  }

  #findRegisters(end: Name): Outcome<EndCommands> {
    const { line } = this.#entry;
    if (line === undefined) return broken(`${this.#dut} has no line in rig.yaml`);
    const value = extensionCommands(line, end);
    return value === undefined ? broken(`no register is known for ${end}`) : { ok: true, value };
  }

  async #findFiles(end: Name): Promise<Outcome<EndCommands>> {
    const folders = controllerFolders(this.#entry.sysfs, end);
    const [only, ...others] = folders;
    if (only !== undefined && others.length === 0) {
      return { ok: true, value: controllerCommands(only, end) };
    }
    for (const folder of folders) {
      const file = controllerValueFile(folder, end);
      const answer = await this.#ssh.run(this.#dut, fileExistsCommand(file), SSH_DEADLINE_MS);
      if (answer.ok) return { ok: true, value: controllerCommands(folder, end) };
      if (answer.kind !== 'failed' || answer.code !== NO_SUCH_FILE) {
        return { ok: false, fault: this.#fault(end, answer) };
      }
    }
    return broken(`${end} has no file, looked for ${folders.join(' and ')}`);
  }

  async #run(end: Name, command: string): Promise<Outcome<string>> {
    const answer = await this.#ssh.run(this.#dut, command, SSH_DEADLINE_MS);
    return answer.ok
      ? { ok: true, value: answer.stdout }
      : { ok: false, fault: this.#fault(end, answer) };
  }

  #fault(end: Name, answer: SshResult & { readonly ok: false }): Fault {
    switch (answer.kind) {
      case 'unreachable':
        return { kind: 'dut', dut: this.#dut, reason: oneLine(answer.message) };
      case 'timeout':
        return { kind: 'wire', reason: `${end}: ${oneLine(answer.message)}` };
      case 'failed': {
        const { code, stderr } = answer;
        return { kind: 'wire', reason: `${end}: exit code ${String(code)}, ${oneLine(stderr)}` };
      }
    }
  }
}

function broken(reason: string): Outcome<never> {
  return { ok: false, fault: { kind: 'wire', reason } };
}
