// What a `Runner` and its bootstrap send each other (02 §8). Plain data, checked where it arrives.
import type { InstanceKind, Level, Value } from '@kapsle/module-sdk';
import { z } from 'zod';

/** A `ManifestEntry` as it crosses. */
export interface PlainEntry {
  readonly package: string;
  readonly path: string;
  readonly export?: string | undefined;
  readonly version: string;
  readonly root: string;
  readonly namespaceSegment?: number | undefined;
}

/** The first message to a host. A `Manifest` has maps, so it crosses as lists of pairs. */
export interface SpawnMessage {
  readonly kind: InstanceKind;
  readonly type: string;
  readonly id: string;
  readonly links: readonly string[];
  readonly manifest: {
    readonly kinds: readonly (readonly [string, PlainEntry])[];
    readonly plugins: readonly (readonly [string, readonly (readonly [string, PlainEntry])[]])[];
  };
  readonly runtimeDir: string;
  readonly stateDir: string;
}

/**
 * Every later message to a host. `stop` runs drain, then stop; `halt` only stop (05 §12);
 * `unlink` closes the links of an instance whose call overran; `daemonLogFile` and `privateLinks`
 * get no reply.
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
  | { readonly op: 'privateLinks'; readonly links: readonly string[] };

/**
 * Every message from a host. `retire` answers a `prepareReload` of an instance with no `reload`:
 * the runner has to stop it (02 §8).
 */
export type RunnerMessage =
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

/** A `Value`; `z.json()` would give mutable arrays. */
export const value: z.ZodType<Value> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(value).readonly(),
    z.record(z.string(), value),
  ]),
);

const record = z.record(z.string(), value);

const manifestEntry = z.object({
  package: z.string(),
  path: z.string(),
  export: z.string().optional(),
  version: z.string(),
  root: z.string(),
  namespaceSegment: z.number().optional(),
});

const entries = z.array(z.tuple([z.string(), manifestEntry]));

export const spawnMessage: z.ZodType<SpawnMessage> = z.object({
  kind: z.enum(['driver', 'api']),
  type: z.string(),
  id: z.string(),
  links: z.array(z.string()),
  manifest: z.object({
    kinds: entries,
    plugins: z.array(z.tuple([z.string(), entries])),
  }),
  runtimeDir: z.string(),
  stateDir: z.string(),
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
]);

export const runnerMessage: z.ZodType<RunnerMessage> = z.discriminatedUnion('op', [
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
