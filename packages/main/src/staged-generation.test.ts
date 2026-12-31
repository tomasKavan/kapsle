import { join } from 'node:path';
import { FakeCalendarClock, FakeLogger } from '@kapsle/module-sdk/testing';
import { stageInstall, stageRemoval, stageRollback, stageSync } from '@kapsle/plugin-stage';
import { FakeNpm } from '@kapsle/plugin-stage/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { promoteGeneration } from './promote-generation.js';
import { createGenerationFixture, type GenerationFixture } from './testing/generation-fixtures.js';
import { driverBlock } from './testing/plugin-root-fixtures.js';

const A = '@acme/a';
const B = '@bee/b';

let fx: GenerationFixture;
let log: FakeLogger;
let npm: FakeNpm;

const publish = (name: string, version: string, namespace: string): void => {
  const kapsle = driverBlock(namespace);
  npm.publish({
    name,
    version,
    files: { 'package.json': JSON.stringify({ name, version, kapsle }) },
  });
};

beforeEach(async () => {
  fx = await createGenerationFixture();
  log = new FakeLogger();
  npm = new FakeNpm();
  publish(A, '1.0.0', 'acme');
  publish(A, '2.0.0', 'acme');
  publish(B, '1.0.0', 'bee');
});
afterEach(() => fx.remove());

const target = () => ({
  stateDir: fx.stateDir,
  // no built-in package takes part here
  roots: { builtin: join(fx.stateDir, 'builtin', 'node_modules') },
  kapsleVersion: '1.4.0',
  registry: 'https://registry.test',
});
const install = (name: string, version: string) =>
  stageInstall({ ...target(), source: { npm: { name, version } } }, { npm });
const remove = (name: string) => stageRemoval({ ...target(), name }, { npm });
const sync = (packages: Readonly<Record<string, string>>) =>
  stageSync({ ...target(), packages }, { npm });

/** Stages with `change`, then starts the daemon; returns the generation that was staged. */
async function restartAfter(change: () => Promise<unknown>): Promise<string> {
  expect(await change()).toMatchObject({ ok: true, outcome: 'staged' });
  const staged = await fx.target('next');
  if (staged === undefined) throw new Error('nothing is staged');
  await promoteGeneration({
    stateDir: fx.stateDir,
    log,
    calendar: new FakeCalendarClock(new Date('2026-06-15T12:00:00Z')),
  });
  return staged;
}

const pointers = async () => ({
  previous: await fx.target('previous'),
  current: await fx.target('current'),
  next: await fx.target('next'),
});

describe('[04 §9.2] the start accepts what was staged', () => {
  it('[04 §9.2] the first install becomes `current`', async () => {
    const staged = await restartAfter(() => install(A, '1.0.0'));

    expect(await pointers()).toEqual({ previous: undefined, current: staged, next: undefined });
    expect(log.entries).toEqual([]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['an install', () => install(B, '1.0.0')],
    ['an update', () => install(A, '2.0.0')],
    ['the removal of the only package', () => remove(A)],
    ['a `sync`, with its `spec`,', () => sync({ [A]: '^1.0.0', [B]: '1.0.0' })],
    ['a `sync` of `{}`', () => sync({})],
  ])('[04 §9.2] %s becomes `current`, and `previous` is kept', async (_what, change) => {
    const before = await restartAfter(() => install(A, '1.0.0'));

    const staged = await restartAfter(change);

    expect(await pointers()).toEqual({ previous: before, current: staged, next: undefined });
    expect(log.entries).toEqual([]);
  });

  it('[04 §9.2] a removal that leaves a package becomes `current`, and `previous` is kept', async () => {
    await restartAfter(() => install(A, '1.0.0'));
    const before = await restartAfter(() => install(B, '1.0.0'));

    const staged = await restartAfter(() => remove(A));

    expect(await pointers()).toEqual({ previous: before, current: staged, next: undefined });
    expect(log.entries).toEqual([]);
  });

  it('[04 §9.2] a rollback becomes `current`, and `previous` is the one rolled back', async () => {
    const first = await restartAfter(() => install(A, '1.0.0'));
    const second = await restartAfter(() => install(A, '2.0.0'));

    expect(await restartAfter(() => stageRollback(target()))).toBe(first);

    expect(await pointers()).toEqual({ previous: second, current: first, next: undefined });
    expect(log.entries).toEqual([]);
  });
});
