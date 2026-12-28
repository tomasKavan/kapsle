import { millis, type CallOutcome, type Clock, type Millis } from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import type { DaliBus } from './dali-bus.js';
import type { DiscoverResult } from './discover-result.js';
import type { DaliAddress, DaliBusTransaction, DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import { inTurn } from './in-turn.js';

/** How long INITIALISE stays valid (18 §11). */
const SESSION_VALID = millis(15 * 60_000);
/**
 * IEC 62386-102 gives a gear 100 ms to make its random address (recalled, not checked against its
 * text).
 */
const RANDOMISE_WAIT = millis(100);
/** Random addresses have 24 bits. */
const HIGHEST_ADDRESS = 0xffffff;

/** A method answers a failed frame as a value: a thrown one would be `internal-error`. */
type Answer<T, K extends string = never> = CallOutcome<T, DaliBusExceptionKind | K>;

const done = { ok: true as const, result: undefined };

interface Session {
  readonly initialisedAt: Millis;
  /** No device still to find has a lower random address, unless an answer to COMPARE was lost. */
  low: number;
  /** The device found last, until it is withdrawn. */
  found?: { readonly randomAddress: number; addressed: boolean } | undefined;
}

const searchFrames = (address: number): readonly DaliFrame[] => [
  DaliFrames.searchAddrH(address >> 16),
  DaliFrames.searchAddrM((address >> 8) & 0xff),
  DaliFrames.searchAddrL(address & 0xff),
];

/** The commissioning of one bus and its session (18 §11). */
export class Commissioner {
  readonly #bus: DaliBus;
  readonly #clock: Clock;
  /** Two searches at once would corrupt the search address of the gears. */
  readonly #inTurn = inTurn();
  #session: Session | undefined;

  constructor(bus: DaliBus, clock: Clock) {
    this.#bus = bus;
    this.#clock = clock;
  }

  /** Finds the device with the next lowest random address. */
  discoverNextDevice(): Promise<Answer<DiscoverResult>> {
    return this.#inTurn(async () => {
      const active = await this.#activeSession();
      if (!active.ok) return active;
      const session = active.result;
      if (session.found !== undefined) {
        const { randomAddress } = session.found;
        const withdrawn = await this.#send([...searchFrames(randomAddress), DaliFrames.withdraw()]);
        if (!withdrawn.ok) return withdrawn;
        session.found = undefined;
      }
      const any = await this.#compare(HIGHEST_ADDRESS);
      if (!any.ok) return any;
      if (!any.result) {
        const terminated = await this.#send([DaliFrames.terminate()]);
        if (!terminated.ok) return terminated;
        this.#session = undefined;
        return { ok: true, result: { outcome: 'none' } };
      }
      let low = 0;
      let high = HIGHEST_ADDRESS;
      // A lost "yes" leaves the bound above a device, which would then never be found.
      if (session.low > 0) {
        const missed = await this.#compare(session.low - 1);
        if (!missed.ok) return missed;
        if (missed.result) high = session.low - 1;
        else low = session.low;
      }
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        const below = await this.#compare(middle);
        if (!below.ok) return below;
        if (below.result) high = middle;
        else low = middle + 1;
      }
      session.low = low;
      session.found = { randomAddress: low, addressed: false };
      return { ok: true, result: { outcome: 'found', randomAddress: low } };
    });
  }

  /** Gives the device found last the short address `addr`. */
  setShortAddress(addr: number): Promise<Answer<void, 'no-device' | 'verify-failed'>> {
    return this.#inTurn(async () => {
      const session = this.#runningSession();
      const found = session?.found;
      if (session === undefined || found === undefined || found.addressed) {
        return {
          ok: false,
          kind: 'domain-error',
          domainErrorKind: 'no-device',
          detail: 'no device found that waits for an address',
        };
      }
      const search = searchFrames(found.randomAddress);
      const programmed = await this.#send([...search, DaliFrames.programShortAddress(addr)]);
      if (!programmed.ok) return programmed;
      const verified = await this.#send([DaliFrames.verifyShortAddress(addr)]);
      if (!verified.ok) return verified;
      if (verified.result.backward === undefined) {
        return {
          ok: false,
          kind: 'domain-error',
          domainErrorKind: 'verify-failed',
          detail: `no device answers to short address ${String(addr)}`,
        };
      }
      found.addressed = true;
      const withdrawn = await this.#send([...search, DaliFrames.withdraw()]);
      if (withdrawn.ok) session.found = undefined;
      // The device has the address, whether or not it could be withdrawn.
      this.#bus.gearReplaced(addr);
      return withdrawn.ok ? done : withdrawn;
    });
  }

  /** Takes the short address `addr` away from its device. */
  freeShortAddress(addr: number): Promise<Answer<void>> {
    return this.#free({ kind: 'short', address: addr });
  }

  /** Takes the short address away from every device of the bus. */
  freeAllShortAddresses(): Promise<Answer<void>> {
    return this.#free({ kind: 'broadcast' });
  }

  #free(target: DaliAddress): Promise<Answer<void>> {
    return this.#inTurn(async () => {
      // 0xFF in the DTR means "no short address".
      const freed = await this.#send([
        DaliFrames.setDtr(0xff),
        DaliFrames.storeDtrAsShortAddress(target),
      ]);
      return freed.ok ? done : freed;
    });
  }

  /** The session, unless there is none or it is too old. */
  #runningSession(): Session | undefined {
    const session = this.#session;
    if (session === undefined) return undefined;
    return this.#clock.now() - session.initialisedAt <= SESSION_VALID ? session : undefined;
  }

  /** The running session, or a new one when there is none. */
  async #activeSession(): Promise<Answer<Session>> {
    const running = this.#runningSession();
    if (running !== undefined) return { ok: true, result: running };
    this.#session = undefined;
    const initialisedAt = this.#clock.now();
    const randomised = await this.#send([
      DaliFrames.initialise('unaddressed'),
      DaliFrames.randomise(),
    ]);
    if (!randomised.ok) return randomised;
    await this.#clock.sleep(RANDOMISE_WAIT, this.#bus.halted);
    this.#session = { initialisedAt, low: 0 };
    return { ok: true, result: this.#session };
  }

  /** Whether a device not withdrawn has a random address of at most `address`. */
  async #compare(address: number): Promise<Answer<boolean>> {
    const compared = await this.#send([...searchFrames(address), DaliFrames.compare()]);
    if (!compared.ok) return compared;
    // Any answer is a yes, a garbled one too: several devices answered at once (18 §5).
    return { ok: true, result: compared.result.backward !== undefined };
  }

  /** Sends one entry; its last outcome is the failed one, if any failed. */
  async #send(frames: readonly DaliFrame[]): Promise<Answer<DaliBusTransaction>> {
    const outcome = (await this.#bus.run(frames, 'commissioning')).at(-1);
    if (outcome === undefined) throw new Error('the queue gave no outcome for an entry');
    return outcome;
  }
}
