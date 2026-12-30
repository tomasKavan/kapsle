import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';

import { apiId, createKit, millis, SystemClock, tail, type Response } from '@kapsle/module-sdk';
import { FakeClock } from '@kapsle/module-sdk/testing';
import type { UploadOptions } from '@kapsle/ws-kit';
import { expect } from 'vitest';
import { z } from 'zod';

import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';
import { apiMessaging, runtimeDir, startDriver } from '../harness/ws-driver.js';
import { ask, startUploadApi, stored, type Session } from '../harness/ws-upload.js';

const config = makeConfig({
  id: 'ws-upload-flight',
  title: 'uploaded bytes in requests that are not answered yet',
  description: 'Listener with uploads; a fixture driver whose answers the test holds (33 §9, §13)',
});

const { device, method, Values } = createKit('device');

/** `d1:bundle` takes bytes any number of times, nested in an object and in an array. */
const bundle = device('fixture.bundle', {
  '@': method(
    'mutates',
    Values.string(),
    Values.struct({
      source: Values.struct({ tarball: Values.bytes() }),
      list: Values.array(Values.bytes()),
    }),
  ),
});

const MINUTE = 60_000;
const MIB = 2 ** 20;
/** How long a request of the 33 §9 example may take: it carries up to 80 MiB. */
const ARRIVAL_MS = 30_000;

/** `upload.maxBytes` × `upload.maxRefs` is 200 bytes. */
const SMALL = { maxBytes: 100, maxRefs: 2 };
const BYTES = Buffer.alloc(100, 'a');

/** What the driver answers, without the ids of the request. */
type Answer =
  | Pick<Extract<Response, { ok: true }>, 'ok' | 'body'>
  | Pick<Extract<Response, { ok: false }>, 'ok' | 'error'>;

const DONE: Answer = { ok: true, body: 'done' };
const TIMED_OUT: Answer = {
  ok: false,
  error: { kind: 'deadline-exceeded', detail: 'the driver did not answer in time' },
};
const FAILED: Answer = { ok: false, error: { kind: 'unreachable', detail: 'no device' } };

const UPLOAD_LIMIT = { ok: false, error: { kind: 'ws', code: 'upload-limit' } };
/** The id of the request, which `requests` has matched already (33 §3). */
const RE: unknown = expect.any(String);
/** The api answered; the driver saw nothing. */
const REFUSED = { at: 'api', response: { re: RE, ...UPLOAD_LIMIT } };
const RELAYED = { at: 'driver' };

type Sent =
  | { readonly at: 'api'; readonly response: unknown }
  | {
      readonly at: 'driver';
      /** Has the driver answer; resolves with the response the session gets. */
      answer(res: Answer): Promise<unknown>;
    };

const reSchema = z.looseObject({ re: z.string() });

/**
 * Requests of one session that are open at the same time. It reads the session's messages only
 * while one of its requests has no response.
 */
function requests(session: Session): (id: string) => Promise<unknown> {
  const waiting = new Map<string, (frame: unknown) => void>();
  const read = async (): Promise<void> => {
    while (waiting.size > 0) {
      const frame = await session.messages.next();
      const re = reSchema.safeParse(frame).data?.re;
      if (re === undefined) continue;
      waiting.get(re)?.(frame);
      waiting.delete(re);
    }
  };
  return (id) =>
    new Promise((resolve) => {
      waiting.set(id, resolve);
      // a test that fails leaves a request without a response
      if (waiting.size === 1) read().catch(() => undefined);
    });
}

/** A listener with uploads, linked to a fixture driver that answers a `CALL` when told to. */
async function relaying(ctx: E2eContext, upload: Omit<UploadOptions, 'dir'> = SMALL) {
  const runtime = await runtimeDir(ctx);
  const held: ((res: Answer) => void)[] = [];
  await startDriver(
    runtime,
    (req, answer) =>
      req.method === 'CALL'
        ? new Promise((resolve) => {
            held.push((res) => {
              resolve(answer.then(({ v, id, re }) => ({ v, id, re, ...res })));
            });
          })
        : answer,
    (made) => {
      made.bind(tail('bundle'), bundle);
    },
  );
  const dir = path.join(ctx.dir, 'uploads');
  const api = await startUploadApi({
    upload: { ...upload, dir },
    messaging: await apiMessaging(runtime),
    // the dispatchers read a deadline of the api on the system's clock
    clock: new FakeClock(millis(new SystemClock().now())),
  });

  const open = async () => {
    const session = await api.open();
    // `not-ready` until the api has read the driver's introspection (33 §5)
    await expect.poll(() => ask(session, 'd1:r1', undefined, 'GET')).toMatchObject({ ok: true });
    return { session, responseTo: requests(session) };
  };

  let count = 0;
  /** Calls `d1:bundle` with a payload that names `refs`, in this order. */
  const send = async (
    { session, responseTo }: Awaited<ReturnType<typeof open>>,
    ...refs: string[]
  ): Promise<Sent> => {
    const [first, ...list] = refs.map(($upload) => ({ $upload }));
    count += 1;
    const id = `f${String(count)}`;
    const before = held.length;
    let response: unknown;
    const answered = responseTo(id).then((frame) => (response = frame));
    const payload = { source: { tarball: first }, list };
    session.send({ id, address: 'd1:bundle', method: 'CALL', payload });
    await expect
      .poll(() => response !== undefined || held.length > before, { timeout: ARRIVAL_MS })
      .toBe(true);
    const release = held[before];
    if (release === undefined) return { at: 'api', response };
    return {
      at: 'driver',
      answer: (res) => {
        release(res);
        return answered;
      },
    };
  };

  /** {@link send}, for a request that the driver must get. */
  const relayed = async (...args: Parameters<typeof send>) => {
    const sent = await send(...args);
    if (sent.at === 'driver') return sent;
    throw new Error(`not relayed: ${JSON.stringify(sent.response)}`);
  };

  return { api, dir, open, send, relayed, calls: () => held.length };
}

e2e(config, (test) => {
  test('[33 §13] one ref repeated above the limit → upload-limit, no call', async ({ ctx }) => {
    const { api, open, send, calls } = await relaying(ctx);
    const client = await open();
    const ref = await stored(api, client.session, BYTES);

    await expect(send(client, ref, ref, ref)).resolves.toEqual(REFUSED);

    expect(calls()).toBe(0);
  });

  test('[33 §13] a second request while the first is unanswered → upload-limit', async ({
    ctx,
  }) => {
    const { api, open, send, relayed, calls } = await relaying(ctx);
    const client = await open();
    const ref = await stored(api, client.session, BYTES);
    await relayed(client, ref, ref);

    await expect(send(client, ref)).resolves.toEqual(REFUSED);

    expect(calls()).toBe(1);
  });

  test('[33 §13] the same request after the answer → relayed', async ({ ctx }) => {
    const { api, open, send, relayed } = await relaying(ctx);
    const client = await open();
    const ref = await stored(api, client.session, BYTES);
    const first = await relayed(client, ref, ref);
    await expect(send(client, ref)).resolves.toEqual(REFUSED);

    await expect(first.answer(DONE)).resolves.toMatchObject({ ok: true, body: 'done' });

    const second = await relayed(client, ref);
    await expect(second.answer(DONE)).resolves.toMatchObject({ ok: true });
  });

  test('[33 §13] after deadline-exceeded the bytes count until the ref expires', async ({
    ctx,
  }) => {
    const { api, open, send, relayed } = await relaying(ctx);
    const client = await open();
    const ref = await stored(api, client.session, BYTES);
    const first = await relayed(client, ref, ref);
    await expect(first.answer(TIMED_OUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'deadline-exceeded' },
    });
    await expect(send(client, ref)).resolves.toEqual(REFUSED);
    await api.pass(5 * MINUTE);
    const later = await stored(api, client.session, BYTES);
    await expect(send(client, later)).resolves.toEqual(REFUSED);

    // past the 10 min of `ref`, not of `later`
    await api.pass(5 * MINUTE + 1000);

    await expect(send(client, later, later)).resolves.toMatchObject(RELAYED);
  });

  test('[33 §13] the bytes in flight of one session leave another its own', async ({ ctx }) => {
    const { api, open, send, relayed } = await relaying(ctx);
    const client = await open();
    const other = await open();
    const ref = await stored(api, client.session, BYTES);
    const own = await stored(api, other.session, BYTES);
    await relayed(client, ref, ref);
    await expect(send(client, ref)).resolves.toEqual(REFUSED);

    await expect(send(other, own, own)).resolves.toMatchObject(RELAYED);
  });

  test('[33 §9] the example: 100 MiB per session, a ref that holds 40 MiB', async ({ ctx }) => {
    // the defaults of 33 §10: 50 MiB and 2 refs
    const { api, open, send, relayed } = await relaying(ctx, {});
    const client = await open();
    const ref = await stored(api, client.session, Buffer.alloc(40 * MIB));

    await expect(send(client, ref, ref, ref)).resolves.toEqual(REFUSED);
    const twice = await relayed(client, ref, ref);
    await expect(send(client, ref)).resolves.toEqual(REFUSED);
    await expect(twice.answer(DONE)).resolves.toMatchObject({ ok: true });

    await expect(send(client, ref)).resolves.toMatchObject(RELAYED);
  }, 60_000);

  test('[33 §9] the limit is maxBytes × maxRefs: at it relayed, one byte above not', async ({
    ctx,
  }) => {
    const { api, open, send, relayed } = await relaying(ctx, { maxBytes: 100, maxRefs: 3 });
    const client = await open();
    const ref = await stored(api, client.session, BYTES);
    const byte = await stored(api, client.session, Buffer.from('b'));

    const at = await relayed(client, ref, ref, ref);
    await expect(at.answer(DONE)).resolves.toMatchObject({ ok: true });

    await expect(send(client, ref, ref, ref, byte)).resolves.toEqual(REFUSED);
  });

  test('[33 §9] each occurrence of every ref counts, in objects and arrays', async ({ ctx }) => {
    const { api, open, send, relayed } = await relaying(ctx);
    const client = await open();
    const small = await stored(api, client.session, Buffer.alloc(60));
    const large = await stored(api, client.session, Buffer.alloc(70));

    // 190 bytes
    const under = await relayed(client, small, large, small);
    await expect(under.answer(DONE)).resolves.toMatchObject({ ok: true });

    // 260 bytes; 130 if a ref counted once
    await expect(send(client, small, large, small, large)).resolves.toEqual(REFUSED);
  });

  test('[33 §9] upload-limit comes before a file is read', async ({ ctx }) => {
    const { api, dir, open, send } = await relaying(ctx);
    const client = await open();
    const ref = await stored(api, client.session, BYTES);
    const own = path.join(dir, apiId('ws'));
    const files = await readdir(own);
    expect(files).toHaveLength(1);
    // reading it now fails
    await Promise.all(files.map((file) => rm(path.join(own, file))));

    await expect(send(client, ref, ref, ref)).resolves.toEqual(REFUSED);
  });

  test('[33 §9] an error answer of the driver frees the bytes', async ({ ctx }) => {
    const { api, open, send, relayed } = await relaying(ctx);
    const client = await open();
    const ref = await stored(api, client.session, BYTES);
    const first = await relayed(client, ref, ref);
    await expect(send(client, ref)).resolves.toEqual(REFUSED);

    await expect(first.answer(FAILED)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'unreachable' },
    });

    await expect(send(client, ref, ref)).resolves.toMatchObject(RELAYED);
  });

  test('[33 §9] a refused request holds no bytes', async ({ ctx }) => {
    const { api, open, send } = await relaying(ctx);
    const client = await open();
    const ref = await stored(api, client.session, BYTES);

    await expect(send(client, ref, ref, ref)).resolves.toEqual(REFUSED);
    await expect(send(client, ref, ref, 'u-unknown')).resolves.toMatchObject({
      at: 'api',
      response: { ok: false, error: { kind: 'ws', code: 'upload-unknown' } },
    });

    await expect(send(client, ref, ref)).resolves.toMatchObject(RELAYED);
  });

  test("[33 §9] after deadline-exceeded a removed ref frees its bytes, not another ref's", async ({
    ctx,
  }) => {
    const { api, open, send, relayed } = await relaying(ctx);
    const client = await open();
    const sooner = await stored(api, client.session, BYTES);
    await api.pass(5 * MINUTE);
    const later = await stored(api, client.session, BYTES);
    const first = await relayed(client, sooner, later);
    await first.answer(TIMED_OUT);

    // past the 10 min of `sooner`, not of `later`
    await api.pass(5 * MINUTE + 1000);
    const next = await stored(api, client.session, BYTES);

    // the 100 bytes of `later` still count
    await expect(send(client, next, next)).resolves.toEqual(REFUSED);
    await expect(send(client, next)).resolves.toMatchObject(RELAYED);
  });
});
