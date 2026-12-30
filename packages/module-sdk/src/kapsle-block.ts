import { isAbsolute } from 'node:path';
import { validRange } from 'semver';
import { z } from 'zod';

const name = z.string().min(1);

const packagePath = name.refine(
  (path) => !isAbsolute(path) && !path.split(/[\\/]/).includes('..'),
  'must be relative to the package root, without `..`',
);

const range = z.string().refine((value) => validRange(value) !== null, 'must be a semver range');

/** The `kapsle` key of a `package.json`, format 2 (04 §3). */
export interface KapsleBlock {
  readonly manifest: 2;
  readonly namespaces?: readonly string[];
  /** Package name → semver range. */
  readonly requires?: Readonly<Record<string, string>>;
  readonly defines?: readonly {
    readonly kind: string;
    readonly path: string;
    readonly export?: string;
    readonly namespaceSegment?: number;
    /** Equals the `KindDefinition`'s (04 §5.1). */
    readonly keptOutside?: true;
  }[];
  readonly contributes?: readonly {
    readonly kind: string;
    readonly id: string;
    readonly path: string;
    readonly export?: string;
  }[];
}

/** Unknown keys are dropped. */
export const kapsleBlock: z.ZodType<KapsleBlock> = z.object({
  manifest: z.literal(2),
  namespaces: z.exactOptional(z.array(name)),
  requires: z.exactOptional(z.record(z.string(), range)),
  defines: z.exactOptional(
    z.array(
      z.object({
        kind: name,
        path: packagePath,
        export: z.exactOptional(name),
        namespaceSegment: z.exactOptional(z.int().positive()),
        keptOutside: z.exactOptional(z.literal(true)),
      }),
    ),
  ),
  contributes: z.exactOptional(
    z.array(z.object({ kind: name, id: name, path: packagePath, export: z.exactOptional(name) })),
  ),
});
