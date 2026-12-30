import { millis } from '@kapsle/module-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FakeOwserver } from './testing/fake-owserver.js';
import {
  adopt,
  body,
  boot,
  cleanUp,
  MANUAL,
  pass,
  send,
  store,
  type Built,
} from './testing/onewire-fixtures.js';

afterEach(cleanUp);

const THERMOMETER = '28.67C6697351FF';
const MULTI = '26.49A3F1000000';
const ID = '2867C6697351FF';
const MID = '2649A3F1000000';
const HIH = 'HIH4000/humidity';

/** Both chips on the bus, with a value for every attribute. */
const bus = (): FakeOwserver =>
  new FakeOwserver()
    .device(THERMOMETER, { temperature: 21.5 })
    .device(MULTI, { temperature: 19.25, VDD: 4.75, [HIH]: 40.5 });

const reads = (built: Built, attribute: string): number =>
  built.bus.reads.filter((read) => read.attribute === attribute).length;

/** The values emitted on `at`. */
const events = ({ ctx }: Built, at: string): unknown[] =>
  ctx.messaging.events
    .filter((event) => String(event.address) === `self:${at}`)
    .map((event) => event.value);

/** Every read takes `ms`, and the wire carries one at a time; `ms` may differ from read to read. */
function slow(built: Built, ms: number | ((nth: number) => number)) {
  const read = built.bus.read.bind(built.bus);
  const started: { romId: string; at: number }[] = [];
  const flying = new Map<string, number>();
  const most = { atOnce: 0 };
  let wire: Promise<unknown> = Promise.resolve();
  vi.spyOn(built.bus, 'read').mockImplementation((romId, attribute) => {
    const key = `${romId}/${attribute}`;
    const count = (flying.get(key) ?? 0) + 1;
    flying.set(key, count);
    most.atOnce = Math.max(most.atOnce, count);
    const answer = wire.then(async () => {
      const nth = started.push({ romId, at: built.ctx.clock.now() }) - 1;
      await built.ctx.clock.sleep(millis(typeof ms === 'number' ? ms : ms(nth)));
      flying.set(key, (flying.get(key) ?? 1) - 1);
      return read(romId, attribute);
    });
    wire = answer.catch(() => undefined);
    return answer;
  });
  return { started, most };
}

/** The warnings, each as one string. */
const warnings = ({ ctx }: Built): string[] =>
  ctx.log.entries
    .filter((entry) => entry.level === 'warn')
    .map((entry) => JSON.stringify([entry.msg, entry.fields]));

/** A duration of `s` seconds, written in seconds or in milliseconds. */
const seconds = (s: number): RegExp => new RegExp(`(?<![\\d.])${String(s)}(000)?(?!\\d)`);

/** Three endpoints of 4 s each do not fit into 10 s. */
async function crowded(): Promise<Built & { readonly timing: ReturnType<typeof slow> }> {
  const built = await boot({ bus: bus() }, { ...MANUAL, scan: { intervalMs: 10_000 } });
  const timing = slow(built, 4_000);
  await adopt(built, { romId: ID }, { romId: MID });
  return { ...built, timing };
}

describe('scan loop', () => {
  it.each([
    ['every 60 s by default', MANUAL, 60_000],
    ['every `scan.intervalMs`', { ...MANUAL, scan: { intervalMs: 5_000 } }, 5_000],
  ])('[16 §7] endpoints are read %s', async (_what, config, every) => {
    const built = await boot({ bus: bus() }, config);
    await adopt(built, { romId: ID });

    await pass(built, every);
    const first = reads(built, 'temperature');
    expect(first).toBeGreaterThan(0);

    await pass(built, every);
    expect(reads(built, 'temperature')).toBe(first + 1);
    await pass(built, every);
    expect(reads(built, 'temperature')).toBe(first + 2);
  });

  it('[16 §7] `GET` never reads the bus; before the first read it answers `unreachable`', async () => {
    const built = await boot({ bus: bus() });
    const read = built.bus.read.bind(built.bus);
    const held: (() => void)[] = [];
    const spy = vi.spyOn(built.bus, 'read').mockImplementation(
      (romId, attribute) =>
        new Promise((resolve) => {
          held.push(() => {
            resolve(read(romId, attribute));
          });
        }),
    );
    await adopt(built, { romId: ID });

    expect(await send(built, 'GET', ID)).toMatchObject({
      ok: false,
      error: { kind: 'unreachable' },
    });

    await pass(built, 60_000);
    for (const answer of held.splice(0)) answer();
    await pass(built, 0);
    const calls = spy.mock.calls.length;
    expect(body(await send(built, 'GET', ID))).toMatchObject({ value: 21.5 });
    await send(built, 'GET', ID);
    expect(spy.mock.calls.length).toBe(calls);
  });

  it('[16 §7] a reading has the time of its last good read and `stale: false`', async () => {
    const built = await boot({ bus: bus() });
    await adopt(built, { romId: ID });

    await pass(built, 60_000);
    expect(body(await send(built, 'GET', ID))).toEqual({
      value: 21.5,
      polled: { readAt: 60, stale: false },
    });

    await pass(built, 60_000);
    expect(body(await send(built, 'GET', ID))).toEqual({
      value: 21.5,
      polled: { readAt: 120, stale: false },
    });
  });

  it('[16 §7] an event fires when a value changes, not when it is read again', async () => {
    const built = await boot({ bus: bus() });
    await adopt(built, { romId: ID });
    await pass(built, 60_000);
    const before = events(built, ID).length;

    await pass(built, 180_000);
    expect(events(built, ID).length).toBe(before);

    built.bus.set(THERMOMETER, 'temperature', 22.5);
    await pass(built, 60_000);

    expect(events(built, ID).slice(before)).toEqual([expect.objectContaining({ value: 22.5 })]);
  });

  it('[16 §7] `scanFactor: 10` is read on the tenth tick and not before', async () => {
    const built = await boot({ bus: bus() });
    await adopt(built);
    body(await store(built, { romId: MID, endpoints: { VDD: { scanFactor: 10 } } }));

    await pass(built, 9 * 60_000);
    expect(reads(built, 'temperature')).toBe(9);
    expect(reads(built, 'VDD')).toBe(0);
    await pass(built, 60_000);
    expect(reads(built, 'VDD')).toBe(1);

    await pass(built, 9 * 60_000);
    expect(reads(built, 'VDD')).toBe(1);
    await pass(built, 60_000);
    expect(reads(built, 'VDD')).toBe(2);
  });

  it('[16 §7] a read slower than the interval never runs twice at once', async () => {
    const built = await boot({ bus: bus() });
    const { started, most } = slow(built, 150_000);
    await adopt(built, { romId: ID });

    await pass(built, 900_000);

    expect(started.length).toBeGreaterThan(1);
    expect(most.atOnce).toBe(1);
  });
});

describe('auto-throttle', () => {
  it('[16 §7] reads that do not fit lengthen the effective interval', async () => {
    const built = await crowded();

    await pass(built, 120_000);

    const starts = built.timing.started.filter(({ romId }) => romId === THERMOMETER);
    expect(starts.length).toBeGreaterThan(2);
    const gaps = starts.slice(1).map(({ at }, i) => at - (starts[i]?.at ?? 0));
    expect(Math.min(...gaps.slice(1))).toBeGreaterThanOrEqual(12_000);
    expect(built.timing.most.atOnce).toBe(1);
    expect(warnings(built)).not.toEqual([]);
  });

  it('[16 §7] one warning names the requested and the effective interval', async () => {
    const built = await crowded();

    await pass(built, 300_000);

    expect(warnings(built)).toHaveLength(1);
    expect(warnings(built)[0]).toMatch(seconds(10));
    expect(warnings(built)[0]).toMatch(seconds(12));
  });

  it('[16 §7] a new effective interval is warned of once more', async () => {
    const built = await crowded();
    await pass(built, 300_000);

    body(await store(built, { romId: MID, endpoints: { [HIH]: { enabled: true } } }));
    await pass(built, 300_000);

    expect(warnings(built)).toHaveLength(2);
    expect(warnings(built)[1]).toMatch(seconds(16));
  });

  it('[16 §7] cycles made uneven by `scanFactor` do not repeat the warning', async () => {
    const built = await boot({ bus: bus() }, { ...MANUAL, scan: { intervalMs: 10_000 } });
    slow(built, 4_000);
    // Three reads in one cycle, four in the next: 12 s and 16 s.
    await adopt(
      built,
      { romId: ID },
      { romId: MID, endpoints: { [HIH]: { enabled: true, scanFactor: 2 } } },
    );

    await pass(built, 300_000);

    expect(reads(built, HIH)).toBeGreaterThan(2);
    expect(warnings(built)).toHaveLength(1);
    expect(warnings(built)[0]).toMatch(seconds(10));
  });

  it('[16 §10] read times that vary from cycle to cycle do not repeat the warning', async () => {
    const built = await boot({ bus: bus() }, { ...MANUAL, scan: { intervalMs: 10_000 } });
    // Three reads a cycle: 12 s and 13.2 s in turn.
    const { started } = slow(built, (nth) => (Math.floor(nth / 3) % 2 === 0 ? 4_000 : 4_400));
    await adopt(built, { romId: ID }, { romId: MID });

    await pass(built, 300_000);

    expect(started.length).toBeGreaterThan(12);
    expect(warnings(built)).toHaveLength(1);
  });
});
