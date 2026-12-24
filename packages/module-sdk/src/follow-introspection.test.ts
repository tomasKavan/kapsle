import { setImmediate } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import { followIntrospection, type IntrospectAnswer } from './index.js';
import { FixtureSource, ref } from './testing/introspection-fixtures.js';

async function follow(source: FixtureSource) {
  const answers: IntrospectAnswer[] = [];
  const stop = followIntrospection(source, (a) => answers.push(a));
  await setImmediate();
  return { answers, stop };
}

describe('followIntrospection()', () => {
  it('[09 §8] delivers a full first, then each change in order', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const first = source.full();
    const { answers } = await follow(source);

    const one = source.change({ 'DI.02': ref('DI.02') });
    const two = source.change({ 'DI.01': null });
    await setImmediate();

    expect(answers).toEqual([first, one, two]);
    expect(source.gets).toEqual([undefined]);
  });

  it('[09 §8] a dropped change: get(since) and the merged change', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const first = source.full();
    const { answers } = await follow(source);

    source.change({ 'DI.02': ref('DI.02') }, { dropped: true });
    source.change({ 'DI.03': ref('DI.03') });
    await setImmediate();

    expect(source.gets).toEqual([undefined, { epoch: 'e1', n: 0 }]);
    expect(answers).toEqual([
      first,
      expect.objectContaining({
        form: 'change',
        from: { epoch: 'e1', n: 0 },
        to: { epoch: 'e1', n: 2 },
        devices: { 'DI.02': ref('DI.02'), 'DI.03': ref('DI.03') },
      }),
    ]);

    // The generation moved with the merged change: the next one needs no `get`.
    const next = source.change({ 'DI.01': null });
    await setImmediate();

    expect(answers.at(-1)).toEqual(next);
    expect(source.gets).toHaveLength(2);
  });

  it('[09 §8] after a restart (new epoch) a full', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const { answers } = await follow(source);

    source.restart();
    source.change({ 'DI.02': ref('DI.02') });
    await setImmediate();

    expect(answers).toHaveLength(2);
    expect(answers[1]).toEqual(source.full());

    const next = source.change({ 'DI.01': null });
    await setImmediate();

    expect(answers.at(-1)).toEqual(next);
    expect(answers).toHaveLength(3);
  });

  it('[09 §6] calls watch before get(); a change in between is not lost', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    source.holdNextGet();
    const { answers } = await follow(source);

    expect(source.log).toEqual(['watch', 'get']);

    source.change({ 'DI.02': ref('DI.02') });
    await setImmediate();
    source.release();
    await setImmediate();

    // Whatever the way, the answers form an unbroken chain up to the newest generation.
    expect(answers[0]?.form).toBe('full');
    let n: number | undefined;
    for (const answer of answers) {
      if (answer.form === 'full') n = answer.generation.n;
      else {
        expect(answer.from.n).toBe(n);
        n = answer.to.n;
      }
    }
    expect(n).toBe(1);
  });

  it('[09 §6] unsubscribe stops watch; nothing is delivered after it', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const { answers, stop } = await follow(source);

    stop();
    source.change({ 'DI.02': ref('DI.02') });
    await setImmediate();

    expect(source.watchers).toBe(0);
    expect(answers).toHaveLength(1);
  });

  it('[09 §6] unsubscribe before get() answers delivers nothing', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    source.holdNextGet();
    const { answers, stop } = await follow(source);

    stop();
    source.release();
    await setImmediate();

    expect(source.watchers).toBe(0);
    expect(answers).toEqual([]);
  });
});
