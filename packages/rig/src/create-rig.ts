import { checkRig, type ResetStep } from './check-rig.js';
import type { DaliController } from './dali-controller.js';
import type { DutName } from './dut-name.js';
import { dutOf } from './dut-of.js';
import { answers, shutDown } from './dut-power-state.js';
import type { DutSsh } from './dut-ssh.js';
import { HOST_ANALOG_OUT, HOST_RELAYS } from './host-boards.js';
import type { HostIo } from './host-io.js';
import { nameParts } from './name-parts.js';
import type { Name } from './name.js';
import { relayContact, type RelayContact } from './relay-contact.js';
import { RigError } from './rig-error.js';
import type { Loop, RigFile } from './rig-file.js';
import type { Rig } from './rig.js';
import type { SelfCheck } from './self-check.js';
import type { Signal } from './signal.js';

/** Our own choice, not measured: a generous upper bound (test-rig/02 §4). */
const BOOT_DEADLINE_MS = 3 * 60_000;

/** What a rig is made of. */
export interface RigDeps {
  readonly io: HostIo;
  readonly ssh: DutSsh;
  /** How long `use()` waits for the SSH of the wanted DUT; 3 minutes by default. */
  readonly bootDeadlineMs?: number;
}

/** Makes the rig of a `rig.yaml`. It moves nothing before the first call, and waits with `setTimeout`. */
export function createRig(file: RigFile, deps: RigDeps): Rig {
  return new WiredRig(file, deps);
}

class WiredRig implements Rig {
  readonly #file: RigFile;
  readonly #deps: RigDeps;
  /** The DUT that alone has power, and the contacts opened for that. */
  #used: { readonly dut: DutName; readonly cuts: readonly RelayContact[] } | undefined;

  constructor(file: RigFile, deps: RigDeps) {
    this.#file = file;
    this.#deps = deps;
  }

  use(dut: DutName): Promise<void> {
    return this.#use(dut, (name, on) => this.#deps.io.relay(name, on));
  }

  async #use(dut: DutName, relay: HostIo['relay']): Promise<void> {
    const { ssh, bootDeadlineMs = BOOT_DEADLINE_MS } = this.#deps;
    const other = dut === 'MC.02' ? 'MC.03' : 'MC.02';
    const cuts = this.#feeds(other);
    const feeds = this.#feeds(dut);

    this.#used = undefined;
    await shutDown(ssh, other);
    for (const contact of cuts) await close(contact, false, relay);
    for (const contact of feeds) await close(contact, true, relay);
    this.#used = { dut, cuts };

    if (!(await answers(ssh, dut, bootDeadlineMs))) {
      throw new RigError(
        'dut-silent',
        `${dut} did not answer over SSH within ${String(bootDeadlineMs)} ms`,
      );
    }
  }

  ends(signal: Signal, of?: Name): readonly Name[] {
    const component = of ?? this.#inUse();
    this.#checkOwn(component);
    return this.#file.wires
      .flatMap(({ from, to }) => [from, to])
      .filter((end) => {
        const parts = nameParts(end);
        return parts.component === component && parts.signal === signal;
      });
  }

  loops(): readonly Loop[] {
    const dut = this.#inUse();
    return this.#file.loops.filter(({ from }) => dutOf(this.#file.duts, from) === dut);
  }

  async drive(input: Name, value: boolean | number): Promise<void> {
    this.#checkOwn(input);
    const wire = this.#file.wires.find(({ to }) => to === input);
    if (wire === undefined) throw refused(`the host does not drive ${input}`);

    const contact = relayContact(wire.from);
    if (contact !== undefined && typeof value === 'boolean') {
      await this.#close(contact, value);
    } else if (contact === undefined && typeof value === 'number') {
      await this.#deps.io.analogOut(wire.from, value);
    } else {
      throw refused(`${input} cannot be set to ${String(value)}`);
    }
  }

  async read(output: Name): Promise<boolean | number> {
    this.#checkOwn(output);
    const wire = this.#file.wires.find(({ from }) => from === output);
    if (wire === undefined) throw refused(`the host does not watch ${output}`);

    if (nameParts(wire.to).signal === 'DI') {
      return (await this.#deps.io.input(wire.to)) !== wire.invert;
    }
    const { gain, offset } = this.#file.calibration[wire.to] ?? { gain: 1, offset: 0 };
    return (await this.#deps.io.analogIn(wire.to)) * gain + offset;
  }

  async power(part: Name, on: boolean): Promise<void> {
    await this.#close(this.#feed(part), on);
  }

  async dali(controller: DaliController): Promise<void> {
    await this.#close(contactOf(this.#file.dali[controller]), true);
  }

  selfCheck(): Promise<SelfCheck> {
    const { io, ssh } = this.#deps;
    return checkRig(this.#file, {
      rig: this,
      io,
      ssh,
      use: (dut, relay) => this.#use(dut, relay),
      resetSteps: () => this.#resetSteps(),
    });
  }

  async reset(): Promise<void> {
    for (const { run } of this.#resetSteps()) await run();
  }

  #resetSteps(): readonly ResetStep[] {
    const { io } = this.#deps;
    const kept = this.#used?.cuts.map(({ relay }) => relay) ?? [];
    return [
      ...HOST_RELAYS.filter((relay) => !kept.includes(relay)).map((relay) => ({
        output: relay,
        run: () => io.relay(relay, false),
      })),
      { output: HOST_ANALOG_OUT, run: () => io.analogOut(HOST_ANALOG_OUT, 0) },
    ];
  }

  #inUse(): DutName {
    if (this.#used === undefined) throw refused('no DUT is in use');
    return this.#used.dut;
  }

  #checkOwn(name: Name): void {
    const dut = this.#inUse();
    if (dutOf(this.#file.duts, name) !== dut) throw refused(`${name} does not belong to ${dut}`);
  }

  /** The contacts that feed a DUT and its parts. */
  #feeds(dut: DutName): readonly RelayContact[] {
    return [dut, ...this.#file.duts[dut].parts].map((part) => this.#feed(part));
  }

  #feed(part: Name): RelayContact {
    const contact = this.#file.cuts[part];
    if (contact === undefined) throw refused(`${part} has no cut`);
    return contactOf(contact);
  }

  #close(contact: RelayContact, closed: boolean): Promise<void> {
    return close(contact, closed, (name, on) => this.#deps.io.relay(name, on));
  }
}

function close(contact: RelayContact, closed: boolean, relay: HostIo['relay']): Promise<void> {
  return relay(contact.relay, closed === contact.closedWhen);
}

function refused(message: string): RigError {
  return new RigError('refused', message);
}

function contactOf(name: Name): RelayContact {
  const contact = relayContact(name);
  if (contact === undefined) throw new Error(`${name} is not a NO or NC contact of the host`);
  return contact;
}
