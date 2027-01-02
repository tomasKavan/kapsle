/**
 * The power goes off while KV writes are running. The cuts are made once, before the tests, as each
 * one costs a boot; the tests look at what every cut left. No test can prove that a cut hit an open
 * write, so several writers never pause, and there is more than one cut.
 */
import type { Value } from '@kapsle/client';
import type { DutName } from '@kapsle/rig';
import { afterAll, beforeAll, expect, inject, vi } from 'vitest';
import { z } from 'zod';

import { configText } from '../harness/base-config.js';
import { e2e, makeConfig } from '../harness/define.js';
import type { Dut } from '../harness/dut.js';
import { platform } from '../harness/platform-rig.js';

const config = makeConfig({
  id: 'rig10-power-cut',
  title: 'Power cut',
  description:
    'The power goes off during KV writes: the DUT starts again by itself, the store is readable, ' +
    'and what it holds is whole',
});

// the base one and a second store: an api never relays `kv` itself (29 §6)
platform.bringOwnConfig();
const STORE = { type: 'kv-store', path: 'kv/rig10.db' };

const DUT: DutName = inject('rigDut') === 'MC.03' ? 'MC.03' : 'MC.02';
const CUTS = [1, 2, 3] as const;

// Our own choices, not measured: generous upper bounds (test-rig/02 §4).
/** Each writer has some answers, so all of them are at work. */
const WRITING = { timeout: 60_000, interval: 50 };
const SILENT = { timeout: 60_000, interval: 1_000 };
const BOOT = { timeout: 4 * 60_000, interval: 1_000 };
/** From SSH to an answer of the store: a start of `kapsle`. */
const READY = { timeout: 4 * 60_000, interval: 1_000 };
/** All the waits above for each cut, and reserve for the calls between them. */
const CUTS_MS = CUTS.length * 12 * 60_000;
const CLEAN_MS = 10 * 60_000;

/** Written and on the disk before the writers start; no writer touches it. */
const BEFORE = 'before';
/** Set again and again by one writer. */
const CHANGED = 'changed';
/** Each `batch` sets both, sets a marker of its own and deletes the marker of the one before. */
const PAIR = ['batch.left', 'batch.right'] as const;
const markerOf = (version: number): string => `batch.marker.${String(version)}`;
/** One writer sets a new one each time. */
const newKey = (version: number): string => `new.${String(version)}`;

/**
 * 64 to 112 KiB, many pages of the database, and the version is in every page. So a part of a value
 * shows, and a mix of two as well.
 */
function valueOf(key: string, version: number): string {
  const part = `${key}=${String(version)};`;
  return part.repeat(Math.ceil(((64 + (version % 4) * 16) * 1024) / part.length));
}

/** The version of a whole value; what is wrong with any other, in a few words. */
function versionOf(key: string, value: Value): number | string {
  if (typeof value !== 'string') return `broken: a ${typeof value}`;
  const version = Number(/=(\d+);/.exec(value)?.[1] ?? 0);
  return value === valueOf(key, version)
    ? version
    : `broken: ${String(value.length)} characters, starts with ${value.slice(0, 40)}`;
}

/** Runs a command that must succeed. */
async function output(dut: Dut, command: string): Promise<string> {
  const result = await dut.run(command);
  if (!result.ok) throw new Error(`${command}: ${JSON.stringify(result)}`);
  return result.stdout.trim();
}

const bootIdOf = (dut: Dut): Promise<string> => output(dut, 'cat /proc/sys/kernel/random/boot_id');

const listKeys = async (dut: Dut): Promise<readonly string[]> =>
  z.array(z.string()).parse(await dut.call('archive:list'));
const getKey = (dut: Dut, key: string): Promise<Value> => dut.call('archive:get', { key });
const setKey = (dut: Dut, key: string, version: number): Promise<Value> =>
  dut.call('archive:set', { key, value: valueOf(key, version) });
const setBatch = (dut: Dut, version: number): Promise<Value> =>
  dut.call('archive:batch', {
    ops: [
      ...[...PAIR, markerOf(version)].map((key) => ({
        op: 'set',
        key,
        value: valueOf(key, version),
      })),
      { op: 'delete', key: markerOf(version - 1) },
    ],
  });

/** Right after a start the API may answer before it knows the store (29 §5). */
const storeAnswers = (dut: Dut): Promise<readonly string[]> =>
  vi.waitFor(() => listKeys(dut), READY);

async function deleteAllKeys(dut: Dut): Promise<void> {
  const keys = await listKeys(dut);
  await dut.call('archive:batch', { ops: keys.map((key) => ({ op: 'delete', key })) });
}

/** Writes version 1, 2, 3, … without a pause until a write fails, or `stop()`. */
function startWriter(write: (version: number) => Promise<Value>) {
  let started = 0;
  let answered = 0;
  let isStopped = false;
  let error: string | undefined;
  const run = async (): Promise<void> => {
    while (!isStopped) {
      started += 1;
      await write(started);
      answered += 1;
    }
  };
  const ended = run().catch((reason: unknown) => {
    error = String(reason);
  });
  return {
    ended,
    stop: () => {
      isStopped = true;
    },
    /** `error`: why it ended. */
    state: () => ({ started, answered, error }),
  };
}

/** What one cut left. */
interface Found {
  /** The keys at the start of this round, after the cleaning. */
  readonly keysAtStart: readonly string[];
  readonly bootIds: { readonly before: string; readonly after: string };
  /** `active`, `inactive`, `failed`, … */
  readonly unit: string;
  /** Why each writer ended. */
  readonly ends: readonly (string | undefined)[];
  /** The highest version that each writer sent. */
  readonly sent: { readonly changed: number; readonly added: number; readonly batch: number };
  /** Of every key that `list` names: the version of its value, or what is wrong with it. */
  readonly stored: ReadonlyMap<string, number | string>;
}

/** One round: it cleans the store, writes, cuts the power, gives it back and reads everything. */
async function cutDuringWrites(round: number): Promise<Found> {
  const { rig, dut } = await platform.getRig();
  await deleteAllKeys(dut);
  const keysAtStart = await listKeys(dut);
  await setKey(dut, BEFORE, round);
  await setKey(dut, CHANGED, 0);
  await setBatch(dut, 0);
  // also the configuration: a file that is only in memory would be lost with the power
  await output(dut, 'sync');
  const before = await bootIdOf(dut);

  const changed = startWriter((version) => setKey(dut, CHANGED, version));
  const added = startWriter((version) => setKey(dut, newKey(version), version));
  const batch = startWriter((version) => setBatch(dut, version));
  const writers = [changed, added, batch];
  try {
    await vi.waitFor(() => {
      for (const { state } of writers) {
        expect(state().error).toBeUndefined();
        expect(state().answered).toBeGreaterThanOrEqual(3);
      }
    }, WRITING);
    await rig.power(DUT, false);
    await vi.waitFor(async () => {
      expect(await dut.run('true')).toMatchObject({ kind: 'unreachable' });
    }, SILENT);
    // by themselves: the connection looks open, until the harness replaces it for want of an answer
    await Promise.all(writers.map(({ ended }) => ended));
  } finally {
    // for a round that failed before the cut
    for (const { stop } of writers) stop();
    await rig.power(DUT, true);
  }

  // From here on only questions: nothing helps `kapsle` to start.
  const after = await vi.waitFor(() => bootIdOf(dut), BOOT);
  const keys = await storeAnswers(dut);
  const state = await dut.run('systemctl is-active kapsle');
  const stored = new Map<string, number | string>();
  for (const key of keys) {
    const version = await getKey(dut, key).then(
      (value) => versionOf(key, value),
      (error: unknown) => `unreadable: ${String(error)}`,
    );
    stored.set(key, version);
  }
  return {
    keysAtStart,
    bootIds: { before, after },
    // it ends with an error for every state but `active`
    unit: state.ok || state.kind === 'failed' ? state.stdout.trim() : state.message,
    ends: writers.map((writer) => writer.state().error),
    sent: {
      changed: changed.state().started,
      added: added.state().started,
      batch: batch.state().started,
    },
    stored,
  };
}

e2e(config, (test) => {
  const cuts = new Map<number, Found>();
  const foundAfter = (round: number): Found => {
    const found = cuts.get(round);
    if (found === undefined) throw new Error(`cut ${String(round)} was not made`);
    return found;
  };

  beforeAll(async () => {
    const { dut, baseConfig } = await platform.getRig();
    await dut.writeConfig(
      configText({ ...baseConfig, drivers: { ...baseConfig.drivers, archive: STORE } }),
    );
    await dut.restart();
    await storeAnswers(dut);
    for (const round of CUTS) cuts.set(round, await cutDuringWrites(round));
  }, CUTS_MS);

  // Runs also when a cut or a test fails, so the next file finds a DUT with power and no keys.
  afterAll(async () => {
    const { rig, dut } = await platform.getRig();
    await rig.power(DUT, true);
    await storeAnswers(dut);
    await deleteAllKeys(dut);
    expect(await listKeys(dut)).toEqual([]);
  }, CLEAN_MS);

  test.for(CUTS)(
    '[test-rig/02 §4.1] the DUT boots again and `kapsle` runs, with no help: cut %i',
    (round) => {
      const { bootIds, unit } = foundAfter(round);

      expect(bootIds.after).not.toBe(bootIds.before);
      expect(unit).toBe('active');
    },
  );

  // That the WS API answers at all is shown by `stored`: it was read over the new connection.
  test.for(CUTS)(
    '[test-rig/02 §4.1] the cut ends every writer, and the WS API answers again: cut %i',
    (round) => {
      const { ends, stored } = foundAfter(round);

      expect(ends).toHaveLength(3);
      for (const end of ends) expect(end).toContain('connection-lost');
      expect(stored.size).toBeGreaterThan(0);
    },
  );

  test.for(CUTS)(
    '[test-rig/02 §4.1] the store is readable: every listed key has a whole value: cut %i',
    (round) => {
      const wrong = [...foundAfter(round).stored].filter(([, found]) => typeof found === 'string');

      expect(wrong).toEqual([]);
    },
  );

  test.for(CUTS)(
    '[test-rig/02 §4.1] a value from before the writes is still there, unchanged: cut %i',
    (round) => {
      expect(foundAfter(round).stored.get(BEFORE)).toBe(round);
    },
  );

  test.for(CUTS)(
    '[10 §9] a new key is missing, or has the value it was set to: cut %i',
    (round) => {
      const { stored, sent } = foundAfter(round);
      const setByWriter = new Map(
        Array.from({ length: sent.added }, (_, i) => [newKey(i + 1), i + 1]),
      );

      for (const [key, version] of stored) {
        if (key.startsWith('new.')) expect(version, key).toBe(setByWriter.get(key));
      }
    },
  );

  // Which one is not said: 10 §9 promises an answered write only for a crash of the process.
  test.for(CUTS)('[10 §9] a key that existed has one of the values set to it: cut %i', (round) => {
    const { stored, sent } = foundAfter(round);
    const version = stored.get(CHANGED);

    expect(version).toBeTypeOf('number');
    expect(version).toBeGreaterThanOrEqual(0);
    expect(version).toBeLessThanOrEqual(sent.changed);
  });

  test.for(CUTS)('[10 §3] a batch is stored with all of its ops, or none: cut %i', (round) => {
    const { stored, sent } = foundAfter(round);
    const version = Number(stored.get(PAIR[0]));
    const ofBatches = [...stored].filter(([key]) => key.startsWith('batch.'));

    // the pair and one marker, all of the same batch: the marker of the one before is deleted
    expect(new Map(ofBatches)).toEqual(
      new Map([...PAIR, markerOf(version)].map((key) => [key, version])),
    );
    expect(version).toBeLessThanOrEqual(sent.batch);
  });

  test('[10 §3] after the cuts the store takes a new value and gives it back', async () => {
    const { dut } = await platform.getRig();
    const key = 'after';

    await setKey(dut, key, 1);

    expect(versionOf(key, await getKey(dut, key))).toBe(1);
  });

  // A second try of the file starts like the second cut: on what an interrupted round left.
  test.for(CUTS)(
    '[test-rig/02 §4] a round starts on an empty store, whatever was left before: cut %i',
    (round) => {
      expect(foundAfter(round).keysAtStart).toEqual([]);
    },
  );
});
