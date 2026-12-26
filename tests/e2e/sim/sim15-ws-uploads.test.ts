import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { FixtureDriver } from '@kapsle/driver-kit/testing';
import { apiId, createKit, millis, SystemClock, tail } from '@kapsle/module-sdk';
import { FakeClock } from '@kapsle/module-sdk/testing';
import type { UploadOptions, WsExtension } from '@kapsle/ws-kit';
import { expect, onTestFinished, vi } from 'vitest';

import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';
import type { ListenerSetup } from '../harness/ws.js';
import { apiMessaging, runtimeDir, startDriver } from '../harness/ws-driver.js';
import {
  ask,
  grant,
  integrity,
  post,
  startPost,
  startUploadApi,
  uploadedFiles,
  type Session,
  type UploadApi,
} from '../harness/ws-upload.js';

const config = makeConfig({
  id: 'ws-uploads',
  title: 'bytes uploaded over HTTP and used in a request',
  description: 'Listener with uploads; a fixture driver that takes bytes (33 §9, §13)',
});

const { device, method, Values } = createKit('device');

/** `d1:blob` takes bytes, `d1:bundle` takes them nested. */
const uploadTypes = {
  blob: device('fixture.blob', { '@': method('mutates', Values.bytes(), Values.string()) }),
  bundle: device('fixture.bundle', {
    '@': method(
      'mutates',
      Values.struct({
        source: Values.struct({ tarball: Values.bytes() }),
        list: Values.array(Values.bytes()),
      }),
      Values.string(),
    ),
  }),
};

const API = apiId('ws');
const MINUTE = 60_000;
const BYTES = Buffer.from('the bytes of a package');
const OTHER = Buffer.from('other bytes, as long?!');
/** The wire form of `bytes` (06 §4). */
const WIRE = BYTES.toString('base64');

const UPLOAD_UNKNOWN = { ok: false, error: { kind: 'ws', code: 'upload-unknown' } };
const UPLOAD_LIMIT = { ok: false, error: { kind: 'ws', code: 'upload-limit' } };
const TOO_LARGE = { ok: false, error: { kind: 'ws', code: 'upload-too-large' } };

interface Uploads extends UploadApi {
  /** `upload.dir`. */
  readonly dir: string;
  files(): Promise<Buffer[]>;
}

async function start(
  ctx: E2eContext,
  upload: Omit<UploadOptions, 'dir'> = {},
  setup: ListenerSetup = {},
): Promise<Uploads> {
  const dir = path.join(ctx.dir, 'uploads');
  const api = await startUploadApi({ ...setup, upload: { ...upload, dir } });
  return { ...api, dir, files: () => uploadedFiles(dir, API) };
}

function bindDevices(driver: FixtureDriver) {
  return {
    blob: driver.bind(tail('blob'), uploadTypes.blob),
    bundle: driver.bind(tail('bundle'), uploadTypes.bundle),
  };
}

type Devices = ReturnType<typeof bindDevices>;

/** {@link start} linked to a fixture driver, with one session that the driver is ready for. */
async function relaying(ctx: E2eContext, setup: ListenerSetup = {}) {
  const runtime = await runtimeDir(ctx);
  let devices: Devices | undefined;
  await startDriver(runtime, undefined, (made) => {
    devices = bindDevices(made);
  });
  if (devices === undefined) throw new Error('no devices');
  const api = await start(
    ctx,
    {},
    {
      ...setup,
      messaging: await apiMessaging(runtime),
      // the dispatchers read a deadline of the api on the system's clock
      clock: new FakeClock(millis(new SystemClock().now())),
    },
  );
  const session = await api.open();
  // `not-ready` until the api has read the driver's introspection (33 §5)
  await expect.poll(() => ask(session, 'd1:r1', undefined, 'GET')).toMatchObject({ ok: true });
  const { blob, bundle } = devices;
  return { api, session, blob, bundle };
}

/** A ref with its bytes stored. */
async function stored(api: UploadApi, session: Session, bytes: Buffer = BYTES): Promise<string> {
  const { ref } = await grant(session, bytes.length);
  expect((await post(api.port, ref, bytes)).status).toBe(200);
  return ref;
}

/** Calls `d1:blob`, which answers `done`, with the upload `ref`. */
function use(session: Session, blob: Devices['blob'], ref: string): Promise<unknown> {
  blob.callResult('@', { ok: true, result: 'done' });
  return ask(session, 'd1:blob', { $upload: ref });
}

e2e(config, (test) => {
  test('[33 §13] a ref of another session → upload-unknown', async ({ ctx }) => {
    const { api, session, blob } = await relaying(ctx);
    const ref = await stored(api, session);
    const other = await api.open();

    await expect(use(other, blob, ref)).resolves.toMatchObject(UPLOAD_UNKNOWN);

    expect(blob.calls).toEqual([]);
    await expect(use(session, blob, ref)).resolves.toMatchObject({ ok: true });
  });

  test('[33 §13] a second POST after a 200 → 409, the stored bytes unchanged', async ({ ctx }) => {
    const api = await start(ctx);
    const ref = await stored(api, await api.open());

    expect((await post(api.port, ref, OTHER)).status).toBe(409);

    await expect(api.files()).resolves.toEqual([BYTES]);
  });

  test('[33 §13] a second POST while the first is arriving → 409', async ({ ctx }) => {
    const api = await start(ctx);
    const { ref } = await grant(await api.open());
    const first = await startPost(api.port, ref, BYTES);

    expect((await post(api.port, ref, OTHER)).status).toBe(409);

    expect((await first.finish()).status).toBe(200);
    await expect(api.files()).resolves.toEqual([BYTES]);
  });

  test('[33 §13] a POST after a cut one → 200, nothing of the cut one kept', async ({ ctx }) => {
    const api = await start(ctx);
    const { ref } = await grant(await api.open());
    const cut = await startPost(api.port, ref, Buffer.alloc(1000, 'x'));

    cut.cut();

    // 409 until the server has seen the cut
    await expect.poll(async () => (await post(api.port, ref, BYTES)).status).toBe(200);
    await expect(api.files()).resolves.toEqual([BYTES]);
  });

  test('[33 §13] a wrong sha512 → 422', async ({ ctx }) => {
    const api = await start(ctx);
    const { ref } = await grant(await api.open(), 1024, integrity(OTHER));

    expect((await post(api.port, ref, BYTES)).status).toBe(422);

    await expect.poll(() => api.files()).toEqual([]);
  });

  test('[33 §13] a sha512 of another form in $upload → bad-payload', async ({ ctx }) => {
    const api = await start(ctx, { maxRefs: 1 });
    const session = await api.open();
    const right = integrity(BYTES);
    const digest = right.slice('sha512-'.length);
    const hex = Buffer.from(digest, 'base64').toString('hex');
    const others = [
      digest,
      hex,
      `sha512-${hex}`,
      `sha256-${digest}`,
      `sha512:${digest}`,
      right.slice(0, -10),
      '',
    ];

    for (const sha512 of others) {
      await expect(
        ask(session, '$upload', { maxBytes: 100, sha512 }),
        sha512,
      ).resolves.toMatchObject({ ok: false, error: { kind: 'bad-payload' } });
    }

    // none of them took the one place
    await expect(grant(session, 100, right)).resolves.toBeDefined();
  });

  test('[33 §13] the file is gone after expiry', async ({ ctx }) => {
    const api = await start(ctx);
    await stored(api, await api.open());
    await expect(api.files()).resolves.toEqual([BYTES]);

    await api.pass(10 * MINUTE + 1000);

    await expect.poll(() => api.files()).toEqual([]);
  });

  test('[33 §13] the file is gone after the session closes', async ({ ctx }) => {
    const api = await start(ctx);
    const session = await api.open();
    await stored(api, session);
    const staying = await api.open();
    await stored(api, staying, OTHER);

    session.socket.close();

    await expect.poll(() => api.files()).toEqual([OTHER]);
  });

  test('[33 §13] the start of one api leaves the files of another', async ({ ctx }) => {
    const api = await start(ctx);
    await stored(api, await api.open());

    await start(ctx, {}, { apiId: apiId('second') });

    await expect(api.files()).resolves.toEqual([BYTES]);
  });

  test('[33 §4] $upload CALL answers { ref, exp }; another method → unknown-address', async ({
    ctx,
  }) => {
    const api = await start(ctx);
    const session = await api.open();

    await expect(grant(session, 100)).resolves.toBeDefined();

    for (const other of ['GET', 'SET', 'SUBSCRIBE'] as const) {
      await expect(ask(session, '$upload', { maxBytes: 100 }, other), other).resolves.toMatchObject(
        { ok: false, error: { kind: 'unknown-address' } },
      );
    }
  });

  test('[33 §9] $upload passes the hooks; a refusing hook gives no ref', async ({ ctx }) => {
    let refusing = true;
    const seen: string[] = [];
    const gate: WsExtension = {
      beforeRequest: (request) => {
        seen.push(request.msg.address);
        if (refusing) request.refuse({ kind: 'auth', code: 'denied' });
      },
    };
    const api = await start(ctx, { maxRefs: 1 }, { extensions: [gate] });
    const session = await api.open();

    const refused = await ask(session, '$upload', { maxBytes: 100 });

    expect(refused).toMatchObject({ ok: false, error: { kind: 'auth', code: 'denied' } });
    expect(refused).not.toHaveProperty('body');
    expect(seen).toEqual(['$upload']);
    refusing = false;
    await expect(grant(session)).resolves.toBeDefined();
  });

  test('[33 §9] a ref is new each time, 128 bits, exp = now + 10 min', async ({ ctx }) => {
    const api = await start(ctx, { maxRefs: 20 });
    const session = await api.open();
    // only `Date` is faked: `exp` is on the calendar, and the sockets keep their timers
    const now = new Date('2026-10-30T12:00:00Z');
    vi.useFakeTimers({ toFake: ['Date'], now });
    onTestFinished(() => {
      vi.useRealTimers();
    });

    const grants = [];
    for (let i = 0; i < 20; i += 1) grants.push(await grant(session));

    expect(new Set(grants.map(({ ref }) => ref)).size).toBe(20);
    for (const { ref, exp } of grants) {
      // 128 bits take 22 characters in the densest form a header carries
      expect(ref.length).toBeGreaterThanOrEqual(22);
      expect(exp).toBe(now.getTime() / 1000 + 10 * 60);
    }
  });

  test('[33 §9] POST stores, answers 200 { size, sha512 }; a right sha512 passes', async ({
    ctx,
  }) => {
    const api = await start(ctx);
    const session = await api.open();
    const unchecked = await grant(session);
    const checked = await grant(session, 1024, integrity(BYTES));

    for (const { ref } of [unchecked, checked]) {
      await expect(post(api.port, ref, BYTES)).resolves.toEqual({
        status: 200,
        body: { size: BYTES.length, sha512: integrity(BYTES) },
      });
    }

    await expect(api.files()).resolves.toEqual([BYTES, BYTES]);
  });

  test('[33 §9] unknown, missing or expired ref, ref of a closed session → 404', async ({
    ctx,
  }) => {
    const api = await start(ctx);
    const closing = await api.open();
    const closed = await grant(closing);
    const expired = await grant(await api.open());

    expect((await post(api.port, 'u-unknown', BYTES)).status).toBe(404);
    expect((await post(api.port, undefined, BYTES)).status).toBe(404);
    closing.socket.close();
    await closing.closed;
    await expect.poll(async () => (await post(api.port, closed.ref, BYTES)).status).toBe(404);
    await api.pass(10 * MINUTE + 1000);
    expect((await post(api.port, expired.ref, BYTES)).status).toBe(404);
  });

  test('[33 §9] no Content-Length → 411; the ref can be POSTed again', async ({ ctx }) => {
    const api = await start(ctx);
    const { ref } = await grant(await api.open());

    expect((await post(api.port, ref, OTHER, true)).status).toBe(411);

    await expect.poll(() => api.files()).toEqual([]);
    expect((await post(api.port, ref, BYTES)).status).toBe(200);
    await expect(api.files()).resolves.toEqual([BYTES]);
  });

  test("[33 §9] above the ref's maxBytes → 413; the ref can be POSTed again", async ({ ctx }) => {
    const api = await start(ctx);
    const { ref } = await grant(await api.open(), BYTES.length);

    expect((await post(api.port, ref, Buffer.alloc(BYTES.length + 1))).status).toBe(413);

    await expect.poll(() => api.files()).toEqual([]);
    // exactly `maxBytes` is not above it
    expect((await post(api.port, ref, BYTES)).status).toBe(200);
  });

  test('[33 §9] 422 removes the ref: the next POST is 404, its place is free', async ({ ctx }) => {
    const api = await start(ctx, { maxRefs: 1 });
    const session = await api.open();
    const { ref } = await grant(session, 1024, integrity(BYTES));

    expect((await post(api.port, ref, OTHER)).status).toBe(422);

    expect((await post(api.port, ref, BYTES)).status).toBe(404);
    await expect(grant(session)).resolves.toBeDefined();
  });

  test('[33 §9] upload-too-large: maxBytes above upload.maxBytes', async ({ ctx }) => {
    const api = await start(ctx, { maxBytes: 1000 });
    const session = await api.open();

    await expect(ask(session, '$upload', { maxBytes: 1001 })).resolves.toMatchObject(TOO_LARGE);

    await expect(grant(session, 1000)).resolves.toBeDefined();
  });

  test('[33 §9] upload-limit at upload.maxRefs; an expired ref frees its place', async ({
    ctx,
  }) => {
    const api = await start(ctx, { maxRefs: 1 });
    const session = await api.open();
    const other = await api.open();
    await stored(api, session);

    await expect(ask(session, '$upload', { maxBytes: 100 })).resolves.toMatchObject(UPLOAD_LIMIT);

    // the limit is each session's own
    await expect(grant(other)).resolves.toBeDefined();
    await api.pass(10 * MINUTE + 1000);
    await expect(grant(session)).resolves.toBeDefined();
  });

  test('[33 §9] upload-unknown: an expired ref', async ({ ctx }) => {
    const { api, session, blob } = await relaying(ctx);
    const ref = await stored(api, session);
    await api.pass(10 * MINUTE - 1000);
    await expect(use(session, blob, ref)).resolves.toMatchObject({ ok: true });

    await api.pass(2000);

    await expect(use(session, blob, ref)).resolves.toMatchObject(UPLOAD_UNKNOWN);
    expect(blob.calls).toHaveLength(1);
  });

  test('[33 §9] upload-unknown: a ref without bytes', async ({ ctx }) => {
    const { session, blob } = await relaying(ctx);
    const { ref } = await grant(session);

    await expect(use(session, blob, ref)).resolves.toMatchObject(UPLOAD_UNKNOWN);

    expect(blob.calls).toEqual([]);
  });

  test('[33 §9] the file is in <uploads dir>/<apiId>/', async ({ ctx }) => {
    const api = await start(ctx);

    await stored(api, await api.open());

    await expect(readdir(api.dir)).resolves.toEqual([API]);
    await expect(api.files()).resolves.toEqual([BYTES]);
  });

  test('[33 §9] files are removed when the api stops', async ({ ctx }) => {
    const api = await start(ctx);
    await stored(api, await api.open());

    await api.stop();

    await expect.poll(() => api.files()).toEqual([]);
  });

  test('[33 §9] at start an api empties its own directory', async ({ ctx }) => {
    const dir = path.join(ctx.dir, 'uploads');
    for (const owner of [API, 'other']) {
      await mkdir(path.join(dir, owner), { recursive: true });
      await writeFile(path.join(dir, owner, 'left-over'), owner);
    }

    const api = await start(ctx);

    await expect.poll(() => api.files()).toEqual([]);
    await expect(uploadedFiles(dir, apiId('other'))).resolves.toEqual([Buffer.from('other')]);
  });

  test('[33 §9] an upload above maxMessageBytes reaches the driver', async ({ ctx }) => {
    const { api, session, blob } = await relaying(ctx);
    // twice the default `maxMessageBytes` (33 §11)
    const large = Buffer.alloc(2 * 2 ** 20, 'kapsle');
    const ref = await stored(api, session, large);

    await expect(use(session, blob, ref)).resolves.toMatchObject({ ok: true, body: 'done' });

    // not `toEqual`: a failure would print megabytes
    expect(blob.calls[0]?.payload === large.toString('base64')).toBe(true);
  });

  test('[33 §5] { "$upload": ref } at the root and nested becomes the bytes', async ({ ctx }) => {
    const { api, session, blob, bundle } = await relaying(ctx);
    const ref = await stored(api, session);
    const second = await stored(api, session, OTHER);

    await expect(use(session, blob, ref)).resolves.toMatchObject({ ok: true });
    bundle.callResult('@', { ok: true, result: 'done' });
    await expect(
      ask(session, 'd1:bundle', {
        source: { tarball: { $upload: ref } },
        list: [{ $upload: second }, { $upload: ref }],
      }),
    ).resolves.toMatchObject({ ok: true });

    expect(blob.calls).toEqual([{ field: '@', payload: WIRE }]);
    const other = OTHER.toString('base64');
    expect(bundle.calls).toEqual([
      { field: '@', payload: { source: { tarball: WIRE }, list: [other, WIRE] } },
    ]);
  });

  test('[33 §5] one ref used more than once gives the same bytes', async ({ ctx }) => {
    const { api, session, blob } = await relaying(ctx);
    const ref = await stored(api, session);

    for (let i = 0; i < 3; i += 1) {
      await expect(use(session, blob, ref)).resolves.toMatchObject({ ok: true });
    }

    expect(blob.calls.map(({ payload }) => payload)).toEqual([WIRE, WIRE, WIRE]);
  });

  test('[33 §5] beforeRequest and ctx.sent see the ref, not the bytes', async ({ ctx }) => {
    const seen: unknown[] = [];
    const spy: WsExtension = {
      beforeRequest: (request) => {
        if (request.msg.address === 'd1:blob') {
          seen.push(request.sent.payload, request.msg.payload);
        }
      },
    };
    const { api, session, blob } = await relaying(ctx, { extensions: [spy] });
    const ref = await stored(api, session);

    await expect(use(session, blob, ref)).resolves.toMatchObject({ ok: true });

    expect(seen).toEqual([{ $upload: ref }, { $upload: ref }]);
    expect(blob.calls).toEqual([{ field: '@', payload: WIRE }]);
  });

  test('[33 §10] the default upload.maxBytes is 50 MiB', async ({ ctx }) => {
    const api = await start(ctx);
    const session = await api.open();
    const limit = 50 * 2 ** 20;

    await expect(ask(session, '$upload', { maxBytes: limit + 1 })).resolves.toMatchObject(
      TOO_LARGE,
    );

    await expect(grant(session, limit)).resolves.toBeDefined();
  });

  test('[33 §10] the default upload.maxRefs is 2', async ({ ctx }) => {
    const api = await start(ctx);
    const session = await api.open();
    await grant(session);
    await grant(session);

    await expect(ask(session, '$upload', { maxBytes: 100 })).resolves.toMatchObject(UPLOAD_LIMIT);
  });
});
