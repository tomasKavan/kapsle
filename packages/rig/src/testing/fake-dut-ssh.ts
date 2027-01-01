import type { DutName } from '../dut-name.js';
import type { DutSsh, SshResult } from '../dut-ssh.js';
import type { Name } from '../name.js';
import { SHUTDOWN_COMMAND } from '../shutdown-command.js';
import type { FakeHostIo } from './fake-host-io.js';
import type { FakeRigCall } from './fake-rig-call.js';

/** How long a change takes, in ms on `setTimeout`; 0 is at once. */
export type FakeDelay = number | 'never';

interface FakeDut {
  up: boolean;
  shutdown: FakeDelay;
  boot: FakeDelay;
  timer?: NodeJS.Timeout;
}

interface Answer {
  readonly when: (dut: DutName, command: string) => boolean;
  readonly result: SshResult;
}

/** The relay that cuts a DUT when it is on (test-rig/01 §2.2). */
const CUT: Readonly<Record<DutName, Name>> = { 'MC.02': 'MC.01.RO.08', 'MC.03': 'MC.01.RO.07' };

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
 * Both DUTs, behind the cut relays of a `FakeHostIo`. A DUT that is up ends every command well. It
 * goes down after the shutdown command, and at once when its power is cut. It starts when its power
 * comes back.
 */
export class FakeDutSsh implements DutSsh {
  /** Every call in order. */
  readonly calls: FakeRigCall[];
  readonly #duts: Readonly<Record<DutName, FakeDut>>;
  readonly #answers: Answer[] = [];

  /** @param opts `calls`: a log to share with another fake, for the order between them */
  constructor(opts: { readonly io: FakeHostIo; readonly calls?: FakeRigCall[] }) {
    this.calls = opts.calls ?? [];
    const on = opts.io.relaysOn;
    this.#duts = {
      'MC.02': { up: !on.includes(CUT['MC.02']), shutdown: 0, boot: 0 },
      'MC.03': { up: !on.includes(CUT['MC.03']), shutdown: 0, boot: 0 },
    };
    opts.io.onRelay((relay, isOn) => {
      for (const name of ['MC.02', 'MC.03'] as const) {
        const dut = this.#duts[name];
        if (relay === CUT[name]) turn(dut, !isOn, isOn ? 0 : dut.boot);
      }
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

  /**
   * The result of every command that `when` matches, while the DUT is up. The command then does
   * nothing, a shutdown neither. The last match counts.
   */
  answer(when: (dut: DutName, command: string) => boolean, result: SshResult): void {
    this.#answers.push({ when, result });
  }

  run(dut: DutName, command: string): Promise<SshResult> {
    this.calls.push({ op: 'ssh', dut, command });
    const state = this.#duts[dut];
    if (!state.up) {
      const message = `${dut} does not answer`;
      return Promise.resolve({ ok: false, kind: 'unreachable', message });
    }
    const scripted = this.#answers.findLast(({ when }) => when(dut, command));
    if (scripted !== undefined) return Promise.resolve(scripted.result);
    if (command === SHUTDOWN_COMMAND) turn(state, false, state.shutdown);
    return Promise.resolve({ ok: true, stdout: '' });
  }
}
