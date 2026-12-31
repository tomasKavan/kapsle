/** The world of `stage-fixtures`, with declared `packages`, for the tests of `sync` (04 §9.5). */
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type { FakeClock } from '@kapsle/module-sdk/testing';
import { z } from 'zod';

import type { DeclaredPackages } from '../built-from-packages.js';
import type { NpmRunner } from '../npm-runner.js';
import { stageSync, type StageSyncResult } from '../stage-sync.js';
import {
  createStageFixture,
  pluginBlock,
  REGISTRY,
  type Pin,
  type StageFixture,
} from './stage-fixtures.js';

/** A tarball on the machine. */
export interface Tarball {
  readonly path: string;
  /** What is declared for it: `file:<path>`. */
  readonly spec: string;
  /** What a generation built from it holds. */
  readonly pin: Pin;
}

export interface SyncOptions {
  readonly update?: boolean;
  /** Instead of `npm`. */
  readonly npm?: NpmRunner;
  readonly clock?: FakeClock;
}

export interface SyncFixture extends StageFixture {
  /** Writes `<file>` with a healthy plugin package; other `code` makes other bytes. */
  tarball(file: string, name: string, version: string, code?: string): Promise<Tarball>;
  sync(packages: DeclaredPackages | undefined, options?: SyncOptions): Promise<StageSyncResult>;
  /** Writes the generation `gen` as a `sync` of `packages` leaves it, without touching any link. */
  synced(gen: string, packages: DeclaredPackages): Promise<void>;
  /** The packages of the `staged.json` of `gen`: name → its `spec`, `undefined` without the key. */
  specs(gen: string): Promise<Readonly<Record<string, unknown>>>;
  /** Rewrites one JSON file of a generation. */
  edit(gen: string, file: GenerationFile, change: (json: JsonObject) => void): Promise<void>;
  /** Moves an existing `next` to `gen`, as another staging does. */
  moveNext(gen: string): Promise<void>;
  /** Makes `next` the `current`, as a start does (04 §9.2). */
  restart(): Promise<void>;
}

export type GenerationFile = 'staged.json' | 'package-lock.json';
export type JsonObject = Record<string, unknown>;

const jsonObject = z.record(z.string(), z.unknown());
const stagedJson = z.object({ packages: z.array(z.looseObject({ name: z.string() })) });

export async function createSyncFixture(): Promise<SyncFixture> {
  const fx = await createStageFixture();
  const tarballs = await mkdtemp(join(tmpdir(), 'kapsle-tarballs-'));
  const pathOf = (gen: string, file: string): string => join(fx.pluginsDir, gen, file);
  const read = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'));

  return {
    ...fx,
    tarball: async (file, name, version, code = '') => {
      const path = join(tarballs, file);
      const manifest = { name, version, kapsle: pluginBlock(name.replace(/^@|\/.*$/g, '')) };
      const bytes = fx.npm.pack({
        name,
        version,
        files: { 'package.json': JSON.stringify(manifest), 'dist/index.js': code },
      });
      await writeFile(path, bytes);
      const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
      return { path, spec: `file:${path}`, pin: { name, version, integrity } };
    },
    sync: (packages, { npm = fx.npm, clock, update } = {}) =>
      stageSync(
        {
          ...fx.target,
          registry: REGISTRY,
          packages,
          ...(update === undefined ? {} : { update }),
        },
        { npm, ...(clock === undefined ? {} : { clock }) },
      ),
    synced: async (gen, packages) => {
      await fx.generation(
        gen,
        Object.entries(packages).map(([name, spec]) =>
          spec.startsWith('file:') ? spec : `${name}@${spec}`,
        ),
      );
      const staged = stagedJson.parse(await read(pathOf(gen, 'staged.json')));
      const withSpecs = staged.packages.map((pkg) => ({ ...pkg, spec: packages[pkg.name] }));
      await writeFile(pathOf(gen, 'staged.json'), JSON.stringify({ packages: withSpecs }));
      if (withSpecs.length === 0) {
        // what npm leaves after the only package (04 §9.2)
        const lock = { lockfileVersion: 3, requires: true, packages: {} };
        await writeFile(pathOf(gen, 'package-lock.json'), JSON.stringify(lock));
      }
    },
    specs: async (gen) => {
      const { packages } = stagedJson.parse(await read(pathOf(gen, 'staged.json')));
      return Object.fromEntries(packages.map((pkg) => [pkg.name, pkg['spec']]));
    },
    edit: async (gen, file, change) => {
      const json = jsonObject.parse(await read(pathOf(gen, file)));
      change(json);
      await writeFile(pathOf(gen, file), JSON.stringify(json));
    },
    moveNext: async (gen) => {
      await rm(join(fx.pluginsDir, 'next'));
      await fx.link('next', gen);
    },
    restart: async () => {
      await fx.staged();
      const link = (name: string): string => join(fx.pluginsDir, name);
      if ((await fx.pointers()).current !== undefined) {
        await rename(link('current'), link('previous'));
      }
      await rename(link('next'), link('current'));
    },
    dispose: async () => {
      await rm(tarballs, { recursive: true, force: true });
      await fx.dispose();
    },
  };
}

/** Resolves once `work` sleeps on `clock`, or has ended. No time is waited. */
export async function untilAsleep(clock: FakeClock, work: Promise<unknown>): Promise<void> {
  const progress = { ended: false };
  const end = (): void => {
    progress.ended = true;
  };
  work.then(end, end);
  while (!progress.ended && clock.pending === 0) await setImmediate();
}
