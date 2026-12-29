import type { Value } from '@kapsle/client';
import { Values } from '@kapsle/module-sdk';

import type { HealthState } from './health-state.js';

interface Current {
  readonly state: HealthState;
  readonly since: Date;
  readonly detail: string | undefined;
}

const encode = ({ state, since, detail }: Current): Value => ({
  state,
  since: Values.timestamp().codec.encode(since),
  ...(detail === undefined ? {} : { detail }),
});

/** The health of one driver instance (09 §3.16). */
export class Health {
  #current: Current | undefined;

  /** @returns the new value of `$health`; none when neither `state` nor `detail` changed */
  set(state: HealthState, detail: string | undefined, now: Date): Value | undefined {
    const last = this.#current;
    if (last?.state === state && last.detail === detail) return undefined;
    this.#current = { state, detail, since: last?.state === state ? last.since : now };
    return encode(this.#current);
  }

  /** None before the first `set`. */
  answer(): Value | undefined {
    return this.#current === undefined ? undefined : encode(this.#current);
  }
}
