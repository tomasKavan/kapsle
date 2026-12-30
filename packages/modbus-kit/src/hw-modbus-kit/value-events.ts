import { isDeepStrictEqual } from 'node:util';

import { SourceUnreachable } from '@kapsle/driver-kit';
import type { Logger, Tail, Value } from '@kapsle/module-sdk';

import type { EventField } from './event-field.js';
import type { UnitReachability } from './unit-reachability.js';

type Answer = { readonly field: EventField; readonly value: unknown } | undefined;

/** Emits the fields whose value changed (12 §9), in the order of the changes. */
export class ValueEvents {
  readonly #fields: EventField[] = [];
  readonly #last = new Map<Tail, Value>();
  readonly #reachability: UnitReachability;
  readonly #log: Logger;
  /** Set while an asynchronous `onGet` holds back what follows it. */
  #pending: Promise<void> | undefined;

  constructor(reachability: UnitReachability, log: Logger) {
    this.#reachability = reachability;
    this.#log = log;
  }

  add(field: EventField): void {
    this.#fields.push(field);
  }

  /** The fields reading one of `blocks` may have changed. */
  changed(blocks: readonly string[]): void {
    const answers = this.#fields
      .filter((field) => blocks.some((block) => field.blocks.has(block)))
      .map((field) => this.#ask(field));
    const ready = answers.filter((answer): answer is Answer => !(answer instanceof Promise));
    // At once when possible: it then supersedes what `driver-kit` reads on "reachable again".
    if (this.#pending === undefined && ready.length === answers.length) {
      for (const answer of ready) this.#publish(answer);
      return;
    }
    const next: Promise<void> = (this.#pending ?? Promise.resolve())
      .then(async () => {
        const settled = await Promise.all(answers.map((answer) => Promise.resolve(answer)));
        for (const answer of settled) this.#publish(answer);
      })
      .catch((error: unknown) => {
        this.#log.error('the values of a change were not emitted', error);
      })
      .finally(() => {
        if (this.#pending === next) this.#pending = undefined;
      });
    this.#pending = next;
  }

  #ask(field: EventField): Answer | Promise<Answer> {
    try {
      const value = field.read();
      if (!(value instanceof Promise)) return { field, value };
      return value.then(
        (resolved: unknown) => ({ field, value: resolved }),
        (error: unknown) => this.#noValue(field, error),
      );
    } catch (error) {
      return this.#noValue(field, error);
    }
  }

  #noValue({ tail }: EventField, error: unknown): Answer {
    if (!(error instanceof SourceUnreachable)) {
      this.#log.error('no value of a changed field', error, { tail });
    }
    return undefined;
  }

  #publish(answer: Answer): void {
    if (answer === undefined) return;
    const { field, value } = answer;
    const { device, tail } = field;
    if (this.#reachability.hasBadMode(device)) return;
    // `driver-kit` would drop it, and reads the value itself once the device is reachable.
    if (field.shape === 'channel' && !this.#reachability.isReachable(device)) return;
    try {
      const compared = withoutReadAt(field.encode(value));
      if (this.#last.has(tail) && isDeepStrictEqual(this.#last.get(tail), compared)) return;
      this.#last.set(tail, compared);
      field.emit(value);
    } catch (error) {
      this.#log.error('a changed value was not emitted', error, { tail });
    }
  }
}

/** A new `polled.readAt` alone is no change. */
function withoutReadAt(value: Value): Value {
  if (typeof value !== 'object' || value === null || !('polled' in value)) return value;
  const { polled, ...rest } = value;
  if (typeof polled !== 'object' || polled === null || !('stale' in polled)) return value;
  return { ...rest, polled: { stale: polled.stale } };
}
