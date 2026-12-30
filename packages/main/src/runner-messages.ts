// What a `Runner` and its bootstrap send each other (02 §8). Plain data, checked where it arrives.
import type {
  DynamicFile,
  InstanceKey,
  InstanceKind,
  Level,
  Manifest,
  ManifestEntry,
  Value,
} from '@kapsle/module-sdk';
import { z } from 'zod';

import { dynamicFileSchema } from './dynamic-file-schema.js';
import { instanceKey } from './instance-key-schema.js';
import { value } from './value-schema.js';

export { value };

/** An entry of `Manifest.kinds`. */
export type KindEntry = Manifest['kinds'] extends ReadonlyMap<string, infer Entry> ? Entry : never;

/** The first message to a host. A `Manifest` has maps, so it crosses as lists of pairs. */
export interface SpawnMessage {
  readonly kind: InstanceKind;
  readonly type: string;
  readonly id: string;
  readonly links: readonly string[];
  readonly manifest: {
    readonly kinds: readonly (readonly [string, KindEntry])[];
    readonly plugins: readonly (readonly [string, readonly (readonly [string, ManifestEntry])[]])[];
  };
  readonly runtimeDir: string;
  readonly stateDir: string;
  readonly configDir: string;
}

/**
 * Every later message to a host. `stop` runs drain, then stop; `halt` only stop (05 §12);
 * `unlink` closes the links of an instance whose call overran; `daemonLogFile` and `privateLinks`
 * get no reply. `control` and `controlResult` go to the `main` driver only: a snapshot of
 * `MainControl`, the first one before `configure`, and the answer of a `controlCall`.
 */
export type HostMessage =
  | { readonly op: 'configure'; readonly seq: number; readonly body: Value }
  | { readonly op: 'start'; readonly seq: number }
  | {
      readonly op: 'prepareReload' | 'reload';
      readonly seq: number;
      readonly body: Value;
      readonly links: readonly string[];
    }
  | {
      readonly op: 'relink';
      readonly seq: number;
      readonly links: readonly string[];
      readonly phase: 'prepare' | 'commit';
    }
  | { readonly op: 'stop' | 'halt' | 'unlink' }
  | { readonly op: 'daemonLogFile'; readonly path?: string }
  | { readonly op: 'privateLinks'; readonly links: readonly string[] }
  | { readonly op: 'control'; readonly snapshot: Value }
  | {
      readonly op: 'controlResult';
      readonly id: number;
      readonly error?: string;
      /** What `validate` and `apply` answer. */
      readonly result?: Value;
    };

/** A call of `ctx.mainControl`, answered by the `controlResult` of the same `id`. */
export type ControlCall =
  | {
      readonly op: 'controlCall';
      readonly id: number;
      readonly method: 'restart';
      readonly key: InstanceKey;
    }
  | {
      readonly op: 'controlCall';
      readonly id: number;
      readonly method: 'reload' | 'restartDaemon';
    }
  | {
      readonly op: 'controlCall';
      readonly id: number;
      readonly method: 'validate';
      readonly candidate: DynamicFile;
    }
  | {
      readonly op: 'controlCall';
      readonly id: number;
      readonly method: 'apply';
      readonly candidate: DynamicFile;
      readonly baseRevision: number;
    };

/**
 * Every message from a host. `retire` answers a `prepareReload` of an instance with no `reload`:
 * the runner has to stop it (02 §8).
 */
export type RunnerMessage =
  | ControlCall
  | {
      readonly op: 'result';
      readonly seq: number;
      readonly error?: string | undefined;
      readonly retire?: boolean | undefined;
    }
  | { readonly op: 'drained' }
  | { readonly op: 'stopped'; readonly error?: string | undefined }
  | { readonly op: 'fatal'; readonly detail: string }
  | {
      readonly op: 'log';
      readonly message: {
        readonly level: Level;
        readonly msg: string;
        readonly fields: Readonly<Record<string, Value>>;
        readonly err?: Readonly<Record<string, Value>> | undefined;
      };
    };

const record = z.record(z.string(), value);

/** One schema per key of `Entry`. zod drops unknown keys, so a forgotten one must not compile. */
type ShapeOf<Entry> = { readonly [Key in keyof Entry]-?: z.ZodType<Entry[Key]> };

const manifestEntry = {
  package: z.string(),
  path: z.string(),
  export: z.string().exactOptional(),
  version: z.string(),
  root: z.string(),
} satisfies ShapeOf<ManifestEntry>;

const kindEntry = {
  ...manifestEntry,
  namespaceSegment: z.number().exactOptional(),
  keptOutside: z.literal(true).exactOptional(),
} satisfies ShapeOf<KindEntry>;

const kinds = z.array(z.tuple([z.string(), z.object(kindEntry)]));
const plugins = z.array(z.tuple([z.string(), z.object(manifestEntry)]));

export const spawnMessage: z.ZodType<SpawnMessage> = z.object({
  kind: z.enum(['driver', 'api']),
  type: z.string(),
  id: z.string(),
  links: z.array(z.string()),
  manifest: z.object({
    kinds,
    plugins: z.array(z.tuple([z.string(), plugins])),
  }),
  runtimeDir: z.string(),
  stateDir: z.string(),
  configDir: z.string(),
});

export const hostMessage: z.ZodType<HostMessage> = z.union([
  z.object({ op: z.literal('configure'), seq: z.number(), body: value }),
  z.object({ op: z.literal('start'), seq: z.number() }),
  z.object({
    op: z.enum(['prepareReload', 'reload']),
    seq: z.number(),
    body: value,
    links: z.array(z.string()),
  }),
  z.object({
    op: z.literal('relink'),
    seq: z.number(),
    links: z.array(z.string()),
    phase: z.enum(['prepare', 'commit']),
  }),
  z.object({ op: z.enum(['stop', 'halt', 'unlink']) }),
  z.object({ op: z.literal('daemonLogFile'), path: z.string().exactOptional() }),
  z.object({ op: z.literal('privateLinks'), links: z.array(z.string()) }),
  z.object({ op: z.literal('control'), snapshot: value }),
  z.object({
    op: z.literal('controlResult'),
    id: z.number(),
    error: z.string().exactOptional(),
    result: value.exactOptional(),
  }),
]);

const controlCall = z.discriminatedUnion('method', [
  z.object({
    op: z.literal('controlCall'),
    id: z.number(),
    method: z.literal('restart'),
    key: instanceKey,
  }),
  z.object({
    op: z.literal('controlCall'),
    id: z.number(),
    method: z.enum(['reload', 'restartDaemon']),
  }),
  z.object({
    op: z.literal('controlCall'),
    id: z.number(),
    method: z.literal('validate'),
    candidate: dynamicFileSchema,
  }),
  z.object({
    op: z.literal('controlCall'),
    id: z.number(),
    method: z.literal('apply'),
    candidate: dynamicFileSchema,
    baseRevision: z.number(),
  }),
]);

export const runnerMessage: z.ZodType<RunnerMessage> = z.discriminatedUnion('op', [
  controlCall,
  z.object({
    op: z.literal('result'),
    seq: z.number(),
    error: z.string().optional(),
    retire: z.boolean().optional(),
  }),
  z.object({ op: z.literal('drained') }),
  z.object({ op: z.literal('stopped'), error: z.string().optional() }),
  z.object({ op: z.literal('fatal'), detail: z.string() }),
  z.object({
    op: z.literal('log'),
    message: z.object({
      level: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']),
      msg: z.string(),
      fields: record,
      err: record.optional(),
    }),
  }),
]);
