import { createKit, tail, type CallOutcome, type Response } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { DomainRefusal } from './domain-refusal.js';
import type { DriverKit } from './driver-kit.js';
import { RejectedPayload } from './rejected-payload.js';
import { SourceTimeout } from './source-timeout.js';
import { SourceUnreachable } from './source-unreachable.js';
import { boot, ro } from './testing/bind-fixtures.js';
import { attachWatched, send } from './testing/dispatch-fixtures.js';

const { device, channel, method, Values } = createKit('device');

const lock = device('lock', {
  '@': { ...channel(Values.bool()), errorKinds: ['locked'] as const },
});

const job = device('job', {
  '@': method('mutates', Values.void, undefined, { errorKinds: ['busy'] as const }),
});

const fail = (error: Error) => (): never => {
  throw error;
};
const reject = (error: Error) => () => Promise.reject(error);

/** The one answer to `request`, from a kit whose dispatcher must not reject. */
async function answerOf(
  bind: (kit: DriverKit) => void,
  method: 'GET' | 'SET' | 'CALL',
  logged?: (ctx: ReturnType<typeof boot>['ctx']) => void,
): Promise<Response> {
  const { ctx, plugins, kit } = boot();
  plugins.add('device', lock.kind, lock);
  plugins.add('device', job.kind, job);
  bind(kit);
  const { escaped } = attachWatched(ctx, kit);
  const res = await send(ctx, method, 'x', method === 'SET' ? { payload: true } : {});
  expect(escaped).toEqual([]);
  logged?.(ctx);
  return res;
}

const onSet = (fn: (value: boolean) => boolean | Promise<boolean>) =>
  answerOf((kit) => kit.bindDevice(tail('x'), ro, { '@': { onSet: fn } }), 'SET');
const onLockSet = (error: Error) =>
  answerOf((kit) => kit.bindDevice(tail('x'), lock, { '@': { onSet: fail(error) } }), 'SET');
const onGet = (fn: () => boolean | Promise<boolean>) =>
  answerOf((kit) => kit.bindDevice(tail('x'), ro, { '@': { onGet: fn } }), 'GET');
const onCall = (fn: () => Promise<CallOutcome<void, 'busy'>>) =>
  answerOf((kit) => kit.bindDevice(tail('x'), job, { '@': { onCall: fn } }), 'CALL');

const failed = (error: object) => ({ ok: false, error });

describe('errors a handler throws or resolves', () => {
  it('[09 §8] RejectedPayload from onSet is bad-payload', async () => {
    const thrown = new RejectedPayload('wrong mode');
    const expected = failed({ kind: 'bad-payload', detail: 'wrong mode' });

    expect(await onSet(fail(thrown))).toMatchObject(expected);
    expect(await onSet(reject(thrown))).toMatchObject(expected);
  });

  it('[09 §3.13] RejectedPayload from onCall is bad-payload', async () => {
    const res = await onCall(reject(new RejectedPayload('unknown id')));

    expect(res).toMatchObject(failed({ kind: 'bad-payload', detail: 'unknown id' }));
  });

  it('[09 §8] SourceUnreachable from onSet is unreachable', async () => {
    const res = await onSet(reject(new SourceUnreachable('peer down')));

    expect(res).toMatchObject(failed({ kind: 'unreachable', detail: 'peer down' }));
  });

  it('[09 §8] SourceTimeout from onSet is timeout, with its detail', async () => {
    const thrown = new SourceTimeout('no reply');
    const expected = failed({ kind: 'timeout', detail: 'no reply' });

    expect(await onSet(fail(thrown))).toMatchObject(expected);
    expect(await onSet(reject(thrown))).toMatchObject(expected);
  });

  // Built outside the handler, so that a failing constructor is not taken for the handler's error.
  it('[09 §8] SourceTimeout from onGet is internal-error', async () => {
    const thrown = new SourceTimeout('no reply');
    const expected = failed({ kind: 'internal-error' });

    expect(await onGet(fail(thrown))).toMatchObject(expected);
    expect(await onGet(reject(thrown))).toMatchObject(expected);
  });

  it('[09 §8] SourceTimeout from onCall is internal-error', async () => {
    const thrown = new SourceTimeout('no reply');
    const expected = failed({ kind: 'internal-error' });

    expect(await onCall(fail(thrown))).toMatchObject(expected);
    expect(await onCall(reject(thrown))).toMatchObject(expected);
  });

  it('[09 §3.6] SourceUnreachable from onGet is unreachable', async () => {
    const res = await onGet(fail(new SourceUnreachable('bus down')));

    expect(res).toMatchObject(failed({ kind: 'unreachable', detail: 'bus down' }));
  });

  it('[09 §8] any other error from onGet or onSet is internal-error', async () => {
    const boom = new Error('boom');
    const expected = failed({ kind: 'internal-error' });

    expect(await onGet(fail(boom))).toMatchObject(expected);
    expect(await onGet(reject(boom))).toMatchObject(expected);
    expect(await onSet(fail(boom))).toMatchObject(expected);
    expect(await onSet(reject(boom))).toMatchObject(expected);
  });

  it('[09 §3.6] DomainRefusal of a declared kind is domain-error', async () => {
    const res = await onLockSet(new DomainRefusal('locked'));

    expect(res).toMatchObject(failed({ kind: 'domain-error', domainErrorKind: 'locked' }));
  });

  it('[09 §3.6] DomainRefusal of an undeclared kind is internal-error', async () => {
    const res = await onLockSet(new DomainRefusal('busy'));

    expect(res).toMatchObject(failed({ kind: 'internal-error' }));
  });

  it('[09 §3.6] a domain-error outcome of a declared kind keeps detail and info', async () => {
    const res = await onCall(() =>
      Promise.resolve({
        ok: false,
        kind: 'domain-error',
        domainErrorKind: 'busy',
        detail: 'running',
        info: { left: 3 },
      }),
    );

    expect(res).toMatchObject(
      failed({
        kind: 'domain-error',
        domainErrorKind: 'busy',
        detail: 'running',
        info: { left: 3 },
      }),
    );
  });

  it('[09 §3.6] a domain-error outcome of an undeclared kind is internal-error', async () => {
    const res = await onCall(() =>
      // @ts-expect-error -- a kind the method does not declare
      Promise.resolve({
        ok: false,
        kind: 'domain-error',
        domainErrorKind: 'other',
        detail: 'x',
      }),
    );

    expect(res).toMatchObject(failed({ kind: 'internal-error' }));
  });

  it.each(['unreachable', 'timeout'] as const)(
    '[09 §3.6] an outcome of kind %s is answered as it is',
    async (kind) => {
      const res = await onCall(() =>
        Promise.resolve({ ok: false, kind, detail: 'no reply', info: { tries: 2 } }),
      );

      expect(res).toMatchObject(failed({ kind, detail: 'no reply', info: { tries: 2 } }));
      expect(res).not.toHaveProperty('error.domainErrorKind');
    },
  );

  it('[09 §3.6] any other error from onCall is internal-error and logged', async () => {
    const res = await answerOf(
      (kit) => kit.bindDevice(tail('x'), job, { '@': { onCall: reject(new Error('boom')) } }),
      'CALL',
      (ctx) => {
        expect(ctx.log.entries.map((entry) => entry.level)).toContain('error');
      },
    );

    expect(res).toMatchObject(failed({ kind: 'internal-error' }));
  });
});
