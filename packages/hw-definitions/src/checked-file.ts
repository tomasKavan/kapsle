import type { Issue } from '@kapsle/module-sdk';
import type { z } from 'zod';

import type { Loaded } from './loaded.js';
import { shapeIssues } from './shape-issues.js';

/** The keys of a file that are no part of the result. */
export type FileOnly = { schema?: 1; provenance?: unknown };

/** The content of a file, or every issue of it: those of the rules and those of its shape. */
export function checkedFile<T>(
  rules: readonly Issue[],
  shape: z.ZodSafeParseResult<T & FileOnly>,
): Loaded<T> {
  if (shape.success && rules.length === 0) {
    const value = shape.data;
    // Checked, and no part of the result.
    delete value.schema;
    delete value.provenance;
    return { ok: true, value };
  }
  // A rule says more than the shape fault at the same path.
  const ruled = new Set(rules.map(({ path }) => JSON.stringify(path)));
  const shaped = shape.success ? [] : shapeIssues(shape.error);
  return {
    ok: false,
    issues: [...rules, ...shaped.filter(({ path }) => !ruled.has(JSON.stringify(path)))],
  };
}
