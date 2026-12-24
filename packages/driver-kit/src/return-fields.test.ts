import type { Value } from '@kapsle/client';
import {
  address,
  deadlineFrom,
  driverId,
  messageId,
  millis,
  tail,
  type Request,
} from '@kapsle/module-sdk';
import { fakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import { getReturnFields } from './get-return-fields.js';
import { RejectedPayload } from './rejected-payload.js';
import { SourceUnreachable } from './source-unreachable.js';
import { bus } from './testing/bind-fixtures.js';
import {
  answer,
  attachWatched,
  bootDispatch,
  meter,
  meterHandlers,
  send,
} from './testing/dispatch-fixtures.js';

const bad = { error: 'bad-payload' };
const unknown = { error: 'unknown-address' };
const malformed: readonly Value[] = ['level', 3, true, null, {}, [1], ['level', 2]];

const fields = (returnFields: Value) => ({ options: { returnFields } });

function request(options?: Request['options']): Request {
  return {
    v: 1,
    id: messageId('r1'),
    address: address(driverId('self'), tail('m')),
    method: 'GET',
    deadline: deadlineFrom(fakeContext().clock, millis(1000)),
    origin: { instanceId: driverId('other'), instanceType: 'driver' },
    ...(options === undefined ? {} : { options }),
  };
}

/** A `meter` at `m`, attached. */
function attachedMeter() {
  const { ctx, kit } = bootDispatch();
  const handlers = meterHandlers();
  const set = vi.spyOn(handlers['@'], 'onSet');
  const setLimit = vi.spyOn(handlers.limit, 'onSet');
  const call = vi.spyOn(handlers.reset, 'onCall');
  kit.bindDevice(tail('m'), meter, handlers);
  const watched = attachWatched(ctx, kit);
  return { ctx, set, setLimit, call, ...watched };
}

/** A device without `'@'` at `bus`, attached. */
function attachedBus() {
  const { ctx, kit } = bootDispatch();
  const onSet = vi.fn((value: boolean) => value);
  kit.bindDevice(tail('bus'), bus, {
    input: { onGet: () => true },
    output: { onGet: () => false, onSet },
  });
  kit.attach();
  return { ctx, onSet };
}

describe('getReturnFields', () => {
  it("[09 §3.7] is undefined when absent and gives an array or '*' as sent", () => {
    expect(getReturnFields(request())).toBeUndefined();
    expect(getReturnFields(request({ other: 1 }))).toBeUndefined();
    expect(getReturnFields(request({ returnFields: ['a', 'b'] }))).toEqual(['a', 'b']);
    expect(getReturnFields(request({ returnFields: '*' }))).toBe('*');
  });

  it.each(malformed)('[09 §3.7] throws RejectedPayload for %j', (returnFields) => {
    expect(() => getReturnFields(request({ returnFields }))).toThrow(RejectedPayload);
  });
});

describe('returnFields in the dispatcher', () => {
  it('[09 §3.7] malformed options.returnFields on GET and SET is bad-payload', async () => {
    const { ctx, set } = attachedMeter();

    for (const value of malformed) {
      expect(answer(await send(ctx, 'GET', 'm', fields(value)))).toEqual(bad);
      const res = await send(ctx, 'SET', 'm', { payload: { on: false }, ...fields(value) });
      expect(answer(res)).toEqual(bad);
    }
    expect(set).not.toHaveBeenCalled();
  });

  it("[09 §3.7] GET answers the named fields and '@', or the bare value without", async () => {
    const { ctx } = attachedMeter();

    expect(answer(await send(ctx, 'GET', 'm'))).toEqual({ body: { on: true } });
    expect(answer(await send(ctx, 'GET', 'm', fields(['total', 'level'])))).toEqual({
      body: { '@': { on: true }, total: 5, level: 3 },
    });
    expect(answer(await send(ctx, 'GET', 'm', fields(['@'])))).toEqual({
      body: { '@': { on: true } },
    });
  });

  it('[09 §8] an unknown or CALL-only field is bad-payload and SET writes nothing', async () => {
    const { ctx, set } = attachedMeter();

    for (const name of ['nothing', 'reset']) {
      const asked = fields(['level', name]);
      expect(answer(await send(ctx, 'GET', 'm', asked))).toEqual(bad);
      expect(answer(await send(ctx, 'SET', 'm', { payload: { on: false }, ...asked }))).toEqual(
        bad,
      );
    }
    expect(set).not.toHaveBeenCalled();
  });

  it('[09 §3.7] an unbound optional field named in the array is bad-payload', async () => {
    const { ctx } = attachedMeter();

    expect(answer(await send(ctx, 'GET', 'm', fields(['extra'])))).toEqual(bad);
  });

  it('[09 §3.7] a field named on a field tail is bad-payload and SET writes nothing', async () => {
    const { ctx, setLimit } = attachedMeter();

    expect(answer(await send(ctx, 'GET', 'm.level', fields(['limit'])))).toEqual(bad);
    const res = await send(ctx, 'SET', 'm.limit', { payload: 1, ...fields(['level']) });
    expect(answer(res)).toEqual(bad);
    expect(setLimit).not.toHaveBeenCalled();
  });

  it.each([
    [new SourceUnreachable('bus down'), 'unreachable'],
    [new Error('boom'), 'internal-error'],
  ])('[09 §3.6] a named sibling whose onGet throws %s fails the answer', async (error, kind) => {
    const { ctx, kit } = bootDispatch();
    const level = {
      onGet: (): never => {
        throw error;
      },
    };
    kit.bindDevice(tail('m'), meter, { ...meterHandlers(), level });
    kit.attach();

    for (const asked of [fields(['level']), fields('*')]) {
      expect(answer(await send(ctx, 'GET', 'm', asked))).toEqual({ error: kind });
    }
  });

  it("[09 §8] '*' gives every GET-able field and skips the CALL-only and unbound ones", async () => {
    const { ctx, call } = attachedMeter();

    expect(answer(await send(ctx, 'GET', 'm', fields('*')))).toEqual({
      body: { '@': { on: true }, level: 3, limit: 9, total: 5 },
    });
    expect(call).not.toHaveBeenCalled();
  });

  it('[09 §8] SET naming a channel sibling echoes it without calling its onSet', async () => {
    const { ctx, set, setLimit } = attachedMeter();

    const res = await send(ctx, 'SET', 'm', { payload: { on: false }, ...fields(['limit']) });

    expect(answer(res)).toEqual({ body: { '@': { on: false }, limit: 9 } });
    expect(set).toHaveBeenCalledOnce();
    expect(setLimit).not.toHaveBeenCalled();
  });

  it('[09 §3.7] SET naming a reading sibling writes and reads it back', async () => {
    const { ctx, set } = attachedMeter();

    const res = await send(ctx, 'SET', 'm', { payload: { on: false }, ...fields(['level']) });

    expect(answer(res)).toEqual({ body: { '@': { on: false }, level: 3 } });
    expect(set).toHaveBeenCalledOnce();
  });

  it.each([new SourceUnreachable('bus down'), new Error('boom')])(
    '[09 §8] a sibling read that fails after the write (%s) makes SET answer timeout',
    async (error) => {
      const { ctx, kit } = bootDispatch();
      const handlers = meterHandlers();
      const set = vi.spyOn(handlers['@'], 'onSet');
      const level = {
        onGet: (): never => {
          throw error;
        },
      };
      kit.bindDevice(tail('m'), meter, { ...handlers, level });
      kit.attach();

      for (const asked of [fields(['level']), fields('*')]) {
        set.mockClear();
        const res = await send(ctx, 'SET', 'm', { payload: { on: false }, ...asked });

        expect(answer(res)).toEqual({ error: 'timeout' });
        expect(set).toHaveBeenCalledOnce();
      }
    },
  );

  it('[09 §8] returnFields on CALL, SUBSCRIBE and UNSUBSCRIBE is bad-payload', async () => {
    const { ctx, handler, seen, call } = attachedMeter();

    expect(answer(await send(ctx, 'CALL', 'm.reset', fields(['level'])))).toEqual(bad);
    expect(call).not.toHaveBeenCalled();

    // The messaging layer handles these two itself, so the handler is called directly.
    await send(ctx, 'GET', 'm');
    const got = seen.at(-1);
    if (got === undefined) throw new Error('no request reached the handler');
    for (const method of ['SUBSCRIBE', 'UNSUBSCRIBE'] as const) {
      expect(answer(await handler({ ...got, method, ...fields('*') }))).toEqual(bad);
    }
  });

  it("[09 §8] without '@', GET with returnFields gives the named fields only", async () => {
    const { ctx } = attachedBus();

    expect(answer(await send(ctx, 'GET', 'bus', fields(['output'])))).toEqual({
      body: { output: false },
    });
    expect(answer(await send(ctx, 'GET', 'bus', fields('*')))).toEqual({
      body: { input: true, output: false },
    });
  });

  it("[09 §8] without '@', a bare GET and any SET are unknown-address", async () => {
    const { ctx, onSet } = attachedBus();

    expect(answer(await send(ctx, 'GET', 'bus'))).toEqual(unknown);
    expect(answer(await send(ctx, 'SET', 'bus', { payload: true }))).toEqual(unknown);
    const res = await send(ctx, 'SET', 'bus', { payload: true, ...fields(['output']) });
    expect(answer(res)).toEqual(unknown);
    expect(onSet).not.toHaveBeenCalled();
  });
});
