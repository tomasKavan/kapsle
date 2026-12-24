import {
  connectLink,
  createDispatcher,
  linkSocketPath,
  prepareRuntimeDir,
  type Dispatcher,
  type LinkEnvelope,
} from '@kapsle/main';
import {
  address,
  apiId,
  deadlineFrom,
  driverId,
  messageId,
  millis,
  SystemClock,
  tail,
  type Clock,
  type DriverId,
  type Event,
  type InstanceKind,
  type Request,
} from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { expect, onTestFinished } from 'vitest';

import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';

const config = makeConfig({
  id: 'dispatcher-link',
  title: 'two dispatchers over a real Unix socket',
  description: 'Origin, deadline and resubscribe across a link (05 §7.1, §11; 07 §6.3)',
});

const EXT1 = driverId('ext1');
const target = address(EXT1, tail('di', '01'));

/** What one end reports, in order, for the test to await. */
function inbox<T>() {
  const items: T[] = [];
  const waiting: ((item: T) => void)[] = [];
  return {
    push(item: T): void {
      const next = waiting.shift();
      if (next === undefined) items.push(item);
      else next(item);
    },
    next(): Promise<T> {
      const item = items.shift();
      return item === undefined
        ? new Promise((resolve) => waiting.push(resolve))
        : Promise.resolve(item);
    },
  };
}

async function runtimeDir(ctx: E2eContext): Promise<string> {
  const dir = await prepareRuntimeDir({ mode: 'user', override: ctx.env.KAPSLE_RUNTIME_DIR });
  if (!dir.ok) throw new Error(dir.kind);
  return dir.path;
}

async function start(
  dir: string,
  instanceId: DriverId,
  instanceType: InstanceKind,
  links: readonly DriverId[],
  clock: Clock = new SystemClock(),
): Promise<Dispatcher> {
  const dispatcher = await createDispatcher({
    instanceId,
    instanceType,
    runtimeDir: dir,
    links,
    clock,
    log: new FakeLogger(),
  });
  let closed: Promise<void> | undefined;
  /** Closes once: the test may, and so does the end of the test. */
  const close = () => (closed ??= dispatcher.close());
  onTestFinished(close);
  return { messaging: dispatcher.messaging, close };
}

/** The driver `ext1`, ready, answering with `value`; `seen` is what its handler got. */
async function startDriver(dir: string, value: string) {
  const dispatcher = await start(dir, EXT1, 'driver', []);
  const seen: Request[] = [];
  dispatcher.messaging.onRequest((req) => {
    seen.push(req);
    return Promise.resolve({ v: 1, id: messageId('r'), re: req.id, ok: true, body: value });
  });
  return { dispatcher, seen };
}

/** A dependent of `ext1`; `ups` and `downs` report its link. */
async function startDependent(dir: string, id: string, instanceType: InstanceKind, clock?: Clock) {
  const dispatcher = await start(dir, driverId(id), instanceType, [EXT1], clock);
  const ups = inbox<'up'>();
  const downs = inbox<'down'>();
  let reported = false;
  const report = (up: boolean): void => {
    if (up === reported) return;
    reported = up;
    if (up) ups.push('up');
    else downs.push('down');
  };
  dispatcher.messaging.onLink((_, up) => {
    report(up);
  });
  // The link may be up already.
  report(dispatcher.messaging.links().some(({ up }) => up));
  return { messaging: dispatcher.messaging, ups, downs };
}

/** A clock whose scale starts far from that of the system clock. */
function shifted(offset: number): Clock {
  const system = new SystemClock();
  return {
    now: () => millis(system.now() + offset),
    sleep: (ms, signal) => system.sleep(ms, signal),
  };
}

e2e(config, (test) => {
  test('[05 §13] a Request, a Response and an Event cross two dispatchers', async ({ ctx }) => {
    const dir = await runtimeDir(ctx);
    const driver = await startDriver(dir, 'Kotelna 21 °C');
    const api = await startDependent(dir, 'ws', 'api');
    await api.ups.next();

    await expect(api.messaging.get(target)).resolves.toMatchObject({
      ok: true,
      body: 'Kotelna 21 °C',
    });

    const events = inbox<Event>();
    api.messaging.subscribe(target, (event) => {
      events.push(event);
    });
    expect(await events.next()).toMatchObject({ address: target, value: 'Kotelna 21 °C' });
    driver.dispatcher.messaging.emit('di.01', true);
    expect(await events.next()).toMatchObject({ from: 'ext1', address: target, value: true });
  });

  test('[05 §13] two dependents are stamped with their own id and type, also after a reconnect', async ({
    ctx,
  }) => {
    const dir = await runtimeDir(ctx);
    const first = await startDriver(dir, 'one');
    const api = await startDependent(dir, 'ws', 'api');
    const other = await startDependent(dir, 'home', 'driver');
    await api.ups.next();
    await other.ups.next();
    const stamps = [
      { instanceId: 'ws', instanceType: 'api' },
      { instanceId: 'home', instanceType: 'driver' },
    ];

    await api.messaging.get(target);
    await other.messaging.get(target);
    expect(first.seen.map((req) => req.origin)).toEqual(stamps);

    await first.dispatcher.close();
    await api.downs.next();
    await other.downs.next();
    const second = await startDriver(dir, 'two');
    await api.ups.next();
    await other.ups.next();

    await api.messaging.get(target);
    await other.messaging.get(target);
    expect(second.seen.map((req) => req.origin)).toEqual(stamps);
  });

  test('[05 §13] a request that claims another origin is stamped from its hello', async ({
    ctx,
  }) => {
    const dir = await runtimeDir(ctx);
    const driver = await startDriver(dir, 'value');
    const answers = inbox<LinkEnvelope>();
    const link = connectLink({
      path: linkSocketPath(dir, EXT1),
      hello: { v: 1, instanceId: apiId('ws'), instanceType: 'api' },
      clock: new SystemClock(),
      log: new FakeLogger(),
      onUp: () => {
        link.send({
          v: 1,
          id: messageId('m1'),
          address: target,
          method: 'GET',
          deadline: millis(5_000),
          origin: { instanceId: driverId('admin'), instanceType: 'driver', client: 'c1' },
        });
      },
      onDown: () => undefined,
      onEnvelope: (envelope) => {
        answers.push(envelope);
      },
    });
    onTestFinished(() => {
      link.close();
    });

    expect(await answers.next()).toMatchObject({ re: 'm1', ok: true });
    expect(driver.seen.map((req) => req.origin)).toEqual([
      { instanceId: 'ws', instanceType: 'api', client: 'c1' },
    ]);
  });

  test("[05 §13] the deadline is rebuilt on the receiver's clock", async ({ ctx }) => {
    const dir = await runtimeDir(ctx);
    const receiver = shifted(1_000_000_000);
    const left: number[] = [];
    const driver = await start(dir, EXT1, 'driver', [], receiver);
    driver.messaging.onRequest((req) => {
      left.push(req.deadline - receiver.now());
      return Promise.resolve({ v: 1, id: messageId('r'), re: req.id, ok: true, body: null });
    });
    const sender = new SystemClock();
    const api = await startDependent(dir, 'ws', 'api', sender);
    await api.ups.next();

    const res = await api.messaging.get(target, deadlineFrom(sender, millis(10_000)));

    expect(res).toMatchObject({ ok: true });
    expect(left[0]).toBeGreaterThan(5_000);
    expect(left[0]).toBeLessThanOrEqual(10_000);
  });

  test('[05 §13] a listener that comes back gets the want-list; events resume, Seq restarts', async ({
    ctx,
  }) => {
    const dir = await runtimeDir(ctx);
    const first = await startDriver(dir, 'old');
    const api = await startDependent(dir, 'ws', 'api');
    await api.ups.next();
    const events = inbox<Event>();
    api.messaging.subscribe(target, (event) => {
      events.push(event);
    });
    await events.next();
    let last = 0;
    for (const value of [1, 2, 3, 4, 5]) {
      first.dispatcher.messaging.emit('di.01', value);
      const event = await events.next();
      expect(event.value).toBe(value);
      last = event.seq;
    }

    await first.dispatcher.close();
    await api.downs.next();
    const second = await startDriver(dir, 'new');

    const replayed = await events.next();
    expect(replayed).toMatchObject({ address: target, value: 'new' });
    expect(replayed.seq).toBeLessThan(last);
    second.dispatcher.messaging.emit('di.01', 'later');
    expect(await events.next()).toMatchObject({ value: 'later' });
  });
});
