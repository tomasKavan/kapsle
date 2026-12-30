import { setImmediate } from 'node:timers/promises';

import type { Value } from '@kapsle/client';
import { address, driverId, millis, reservedTails, Values } from '@kapsle/module-sdk';
import type { FakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { boot } from './testing/bind-fixtures.js';
import { answer, send } from './testing/dispatch-fixtures.js';

// The calendar of a fake context starts at the epoch and follows its clock.
const at = (ms: number): Value => Values.timestamp().codec.encode(new Date(ms));

function attached() {
  const { ctx, kit } = boot();
  kit.attach();
  return { ctx, kit };
}

async function get(ctx: FakeContext) {
  return answer(await send(ctx, 'GET', reservedTails.health));
}

/** What was emitted on `$health`. */
async function emitted(ctx: FakeContext): Promise<Value[]> {
  await setImmediate();
  const wanted = address(driverId('self'), reservedTails.health);
  return ctx.messaging.events
    .filter((event) => event.address === wanted)
    .map((event) => event.value);
}

const pass = (ctx: FakeContext) => ctx.clock.advance(millis(1000));

describe('`$health`', () => {
  it('[09 §8] GET is `unknown-address` before the first `setHealth`, also after `attach()`', async () => {
    const { ctx } = attached();

    expect(await get(ctx)).toEqual({ error: 'unknown-address' });
    expect(await emitted(ctx)).toEqual([]);
  });

  it('[09 §8] GET answers the last value set', async () => {
    const { ctx, kit } = attached();

    kit.setHealth('ok');
    expect(await get(ctx)).toEqual({ body: { state: 'ok', since: at(0) } });

    await pass(ctx);
    kit.setHealth('degraded', 'no answer');
    expect(await get(ctx)).toEqual({
      body: { state: 'degraded', since: at(1000), detail: 'no answer' },
    });
  });

  it('[09 §8] a value set before `attach()` is answered too', async () => {
    const { ctx, kit } = boot();
    await pass(ctx);
    kit.setHealth('degraded', 'no answer');
    await pass(ctx);
    kit.attach();

    expect(await get(ctx)).toEqual({
      body: { state: 'degraded', since: at(1000), detail: 'no answer' },
    });
  });

  it('[09 §8] a new `state` emits with a new `since`', async () => {
    const { ctx, kit } = attached();

    for (const state of ['ok', 'degraded', 'offline', 'ok'] as const) {
      await pass(ctx);
      kit.setHealth(state);
    }

    expect(await emitted(ctx)).toEqual([
      { state: 'ok', since: at(1000) },
      { state: 'degraded', since: at(2000) },
      { state: 'offline', since: at(3000) },
      { state: 'ok', since: at(4000) },
    ]);
  });

  it('[09 §8] a new `detail` alone emits with the old `since`', async () => {
    const { ctx, kit } = attached();

    kit.setHealth('degraded', 'no answer');
    await pass(ctx);
    kit.setHealth('degraded', 'connection refused');

    const changed = { state: 'degraded', since: at(0), detail: 'connection refused' };
    expect(await emitted(ctx)).toEqual([
      { state: 'degraded', since: at(0), detail: 'no answer' },
      changed,
    ]);
    expect(await get(ctx)).toEqual({ body: changed });
  });

  it.each([{ detail: undefined }, { detail: 'no answer' }])(
    '[09 §8] a repeated call emits nothing, detail: $detail',
    async ({ detail }) => {
      const { ctx, kit } = attached();

      kit.setHealth('degraded', detail);
      await pass(ctx);
      kit.setHealth('degraded', detail);

      expect(await emitted(ctx)).toHaveLength(1);
      expect(await get(ctx)).toMatchObject({ body: { since: at(0) } });
    },
  );

  it('[09 §8] a call without `detail` removes it', async () => {
    const { ctx, kit } = attached();

    kit.setHealth('degraded', 'no answer');
    await pass(ctx);
    kit.setHealth('degraded');

    const bare = { state: 'degraded', since: at(0) };
    expect((await emitted(ctx)).at(-1)).toEqual(bare);
    expect(await get(ctx)).toEqual({ body: bare });
  });
});
