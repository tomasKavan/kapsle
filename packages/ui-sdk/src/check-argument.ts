import { z } from 'zod';

/**
 * @throws when `argument` does not fit `shape`. The message names the call and each wrong member:
 *   `page.actions: [0].label: …`
 */
export function checkArgument(call: string, shape: z.ZodType, argument: unknown): void {
  const { error } = shape.safeParse(argument);
  if (error === undefined) return;
  const problems = error.issues.map(({ path, message }) =>
    path.length === 0 ? message : `${z.core.toDotPath(path)}: ${message}`,
  );
  throw new Error(`${call}: ${problems.join('; ')}`);
}
