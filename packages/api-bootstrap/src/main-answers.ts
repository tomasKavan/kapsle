// What `main` answers, parsed where it enters (02 §3.1).
import type { ConfigReading } from '@kapsle/module-sdk';
import { z } from 'zod';

import type { SeenInstance } from './listen.js';

/** Only what this api reads is checked. */
const readingShape = z.looseObject({
  revision: z.number(),
  apis: z.record(
    z.string(),
    z.looseObject({
      state: z.string(),
      entry: z.looseObject({ type: z.string(), drivers: z.array(z.string()).optional() }),
    }),
  ),
});

/** The `config` reading (03 §2.3). */
export const configAnswer: z.ZodType<ConfigReading> = z.custom<ConfigReading>(
  (value) => readingShape.safeParse(value).success,
);

const instancesShape = z.array(
  z.looseObject({ kind: z.string(), type: z.string(), links: z.array(z.string()) }),
);

/** The `instances` reading (03 §2.3). */
export const instancesAnswer: z.ZodType<readonly SeenInstance[]> = z.custom<
  readonly SeenInstance[]
>((value) => instancesShape.safeParse(value).success);

/** What of a `ws` entry, as in the file, says its URL (03 §7). */
export interface WsFileEntry {
  readonly publicUrl?: string | undefined;
  readonly listen?:
    | {
        readonly host?: string | undefined;
        readonly port?: number | undefined;
        readonly tls?: object | undefined;
      }
    | undefined;
}

/** Parses {@link WsFileEntry}. */
export const wsEntry: z.ZodType<WsFileEntry> = z.object({
  publicUrl: z.string().optional(),
  listen: z
    .object({
      host: z.string().optional(),
      port: z.number().optional(),
      tls: z.looseObject({}).optional(),
    })
    .optional(),
});

/** The defaults of `listen` in `describe` of the `ws` api (06 §4). */
export const describeAnswer: z.ZodType<{
  forms: {
    config: {
      fields: { listen: { fields: { host: { default: string }; port: { default: number } } } };
    };
  };
}> = z.object({
  forms: z.object({
    config: z.object({
      fields: z.object({
        listen: z.object({
          fields: z.object({
            host: z.object({ default: z.string() }),
            port: z.object({ default: z.number() }),
          }),
        }),
      }),
    }),
  }),
});

/** The `ApplyResult` of `apply` (03 §2.4). */
export const applyAnswer: z.ZodType<
  { outcome: 'applied' } | { outcome: 'invalid'; issues: unknown[] }
> = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('applied') }),
  z.object({ outcome: z.literal('invalid'), issues: z.array(z.unknown()) }),
]);
