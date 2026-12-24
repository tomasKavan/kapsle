import { z } from 'zod';

import type { IntrospectionSource } from './introspection-source.js';
import type { Generation, IntrospectAnswer } from './introspection.js';

const generation = z.object({ epoch: z.string(), n: z.number() });

// Only what following needs: the rest of the payload belongs to the answer's `type` (05 §5).
const header = z.discriminatedUnion('form', [
  z.object({ form: z.literal('full'), generation }),
  z.object({ form: z.literal('change'), from: generation, to: generation }),
]);

const reached = (a: IntrospectAnswer): Generation => (a.form === 'full' ? a.generation : a.to);

/**
 * Follows a driver's table (05 §6): a `full` first, then each `change`, and a `full` again
 * after a restart or a gap too old to merge. Returns the function that unsubscribes.
 */
export function followIntrospection(
  source: IntrospectionSource,
  onAnswer: (a: IntrospectAnswer) => void,
): () => void {
  let held: Generation | undefined;
  /** The latest change that did not fit while a `get` was in flight. */
  let missed: IntrospectAnswer | undefined;
  let getting = false;
  let taken = 0;
  let stopped = false;

  // `stale` adds nothing to what was taken already: an answer can be overtaken on its way.
  const fit = (a: IntrospectAnswer): 'next' | 'stale' | 'gap' => {
    const to = reached(a);
    if (held?.epoch === to.epoch && to.n <= held.n) return 'stale';
    if (a.form === 'full') return 'next';
    return held?.epoch === a.from.epoch && held.n === a.from.n ? 'next' : 'gap';
  };

  const take = (a: IntrospectAnswer): void => {
    held = reached(a);
    taken += 1;
    onAnswer(a);
  };

  const receive = (a: IntrospectAnswer): void => {
    if (stopped || !header.safeParse(a).success) return;
    const verdict = fit(a);
    if (verdict === 'next') take(a);
    else if (verdict === 'gap') {
      if (getting) missed = a;
      else void get();
    }
  };

  const get = async (): Promise<void> => {
    getting = true;
    const before = taken;
    let answer: IntrospectAnswer | undefined;
    try {
      answer = await source.get(held);
    } catch {
      // Not retried by itself: the next change that does not fit asks again.
      answer = undefined;
    }
    getting = false;
    if (stopped) return;

    if (answer !== undefined && header.safeParse(answer).success) {
      const overtaken = taken !== before;
      // Epochs have no order: after a newer answer, a `full` of another one can't be trusted.
      const unordered =
        overtaken && answer.form === 'full' && answer.generation.epoch !== held?.epoch;
      const verdict = fit(answer);
      // Asks again only if something was taken meanwhile, so a bad source can't cause a loop.
      if (unordered || (overtaken && verdict === 'gap')) {
        void get();
        return;
      }
      if (verdict === 'next') take(answer);
    }

    const later = missed;
    missed = undefined;
    if (later !== undefined) receive(later);
  };

  const unwatch = source.watch(receive);
  void get();

  return () => {
    if (stopped) return;
    stopped = true;
    unwatch();
  };
}
